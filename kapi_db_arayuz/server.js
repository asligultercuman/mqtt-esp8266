// =========================================================
// SERVER.JS – FULL AUTH + GOOGLE + MQTT + LOGLAMA + GRUPLAR
// =========================================================

const express = require('express');
const mqtt = require('mqtt');
const path = require('path');
const bodyParser = require('body-parser');
const cors = require('cors');
const { Pool } = require('pg');
const { OAuth2Client } = require('google-auth-library');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');
const nodemailer = require('nodemailer');   // mail ile giriş için kütüpane eklendi.

// =========================================================
// 1. AYARLAR
// =========================================================
const PORT = 3000;
const MQTT_BROKER = 'mqtt://broker.emqx.io';
const API_PREFIX_DOORS = '/api/doors';
const API_PREFIX_AUTH = '/api/auth';
const API_PREFIX_GROUPS = '/api/groups';
const API_PREFIX_SCHED = '/api/scheduler';
const API_PREFIX_MAINT = '/api/maintenance';
const MQTT_TOPIC_COMMAND_PREFIX = 'kapi/';
const JWT_SECRET = 'SüperGizliAnahtarKelime2025';

const GOOGLE_CLIENT_ID = "45497727874-566k4a566l6ll4fb0jlmbpuuhu8b9p3b.apps.googleusercontent.com";
const DB_CONFIG = {
    user: 'postgres',
    host: 'localhost',
    database: 'albayrak_db',
    password: '1234',
    port: 5432,
};

const MAIL_TRANSPORTER = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: 'ozgeks.fb@gmail.com', // Kendi mailin
        pass: 'gdub urfz huxg jkja' // 16 haneli kodun
    }
});

const app = express();
const pool = new Pool(DB_CONFIG);
const googleClient = new OAuth2Client(GOOGLE_CLIENT_ID);
const mqttClient = mqtt.connect(MQTT_BROKER);

// *** CORS GÜNCELLEMESİ ***
app.use(cors({
    origin: true,
    credentials: true
}));

app.use(bodyParser.json());
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

let allDoorStatuses = {};

const verificationCodes = {}; 


// =========================================================
// 2. YARDIMCI FONKSİYONLAR
// =========================================================

function generateCode() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}


// --- YARDIMCI DOĞRULAMA FONKSİYONLARI ---

// 1. Email Format Kontrolü 
function validateEmail(email) {
    // e-posta formatı: birseyler@birseyler.com
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(String(email).toLowerCase());
}

// 2. Şifre Politikası
function checkPasswordPolicy(password) {
    // Regex: En az 6 karakter, en az 1 harf, 1 rakam, 1 özel karakter
    const re = /^(?=.*[A-Za-z])(?=.*\d)(?=.*[!@#$%^&*(),.?":{}|<>])[A-Za-z\d!@#$%^&*(),.?":{}|<>]{6,}$/;
    
    if (!re.test(password)) {
        return "Şifreniz harf, rakam ve özel karakter içermeli!";
    }
    return null; 
}

async function verifyGoogleToken(token) {
    try {
        const ticket = await googleClient.verifyIdToken({ idToken: token, audience: GOOGLE_CLIENT_ID, });
        return ticket.getPayload();
    } catch (error) { return null; }
}

async function getRoleNameById(roleId) {
    try {
        const roleResult = await pool.query('SELECT "rolename" FROM "roles" WHERE "roleid" = $1', [roleId]);
        return roleResult.rows.length > 0 ? roleResult.rows[0].rolename : 'Bilinmiyor';
    } catch (error) { return 'HATA'; }
}

function authenticateToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (!req.cookies || !req.cookies.session_id) {
        console.log("LOG: İstek geldi ama Session Cookie yok (Tarayıcı kapatılmış olabilir).");
        return res.status(401).json({ message: 'Oturum kapalı. Lütfen tekrar giriş yapın.' });
    }

    if (token == null) return res.sendStatus(401);
    
    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.sendStatus(403);
        req.user = user;
        next();
    });
}

async function getDoorModeLogs(doorId) {
    try {
        const logsResult = await pool.query(
            `SELECT
                t1.oldstatus, 
                t1.newstatus, 
                t1.timestamp,
                CASE
                    WHEN t2.userfirstname IS NOT NULL THEN t2.userfirstname || ' ' || t2.usersurname
                    ELSE 'Sistem/MQTT'
                END AS username
            FROM doorstatuslogs AS t1
            LEFT JOIN users AS t2 ON t1.usersuserid = t2.userid
            WHERE t1.doorsdoorid = $1 
            ORDER BY t1.timestamp DESC LIMIT 50`,
            [doorId]
        );

        return logsResult.rows.map(log => {
            let rawNew = log.newstatus || '';
            let rawOld = log.oldstatus || '';

            const parseModeToID = (val) => {
                if (!val) return 0;
                val = val.toString();
                if (val.startsWith('Mod: ')) return parseInt(val.split(': ')[1]);
                const lowerVal = val.toLowerCase();
                if (lowerVal.includes('oto')) return 1;
                if (lowerVal.includes('manuel')) return 2;
                if (lowerVal.includes('serbest')) return 3;
                if (lowerVal.includes('pasif')) return 4;
                if (lowerVal.includes('test')) return 5;
                return 0;
            };

            return {
                Date: log.timestamp,
                OldMode: parseModeToID(rawOld),
                NewMode: parseModeToID(rawNew),
                User: log.username
            };
        });

    } catch (error) {
        console.error(`Log Hatası (Kapı ${doorId}):`, error.message);
        return [];
    }
}

// --- YENİ EKLENEN BAKIM LOGLARI FONKSİYONU ---
async function getMaintenanceLogs(doorId) {
    try {
        const res = await pool.query(
            `SELECT lastmaintenancedate, maintenancetype, faultrecord 
             FROM doormaintenancelog 
             WHERE doorsdoorid = $1 
             ORDER BY lastmaintenancedate DESC LIMIT 10`,
            [doorId]
        );
        return res.rows.map(row => ({
            date: row.lastmaintenancedate, // Postgres Date objesi
            type: row.maintenancetype,
            // Bakım yapan kişi bilgisini faultrecord içine kaydetmiştik, oradan okuyoruz
            person: row.faultrecord 
        }));
    } catch (e) { return []; }
}

// =========================================================
// 3. MQTT
// =========================================================

const MQTT_TOPICS = {
  // Kapıdan Gelenler
  DOOR_STATUS: 'albayrak/doors/+/status',
  DOOR_HEARTBEAT: 'albayrak/doors/+/heartbeat',
  DOOR_SENSOR: 'albayrak/doors/+/sensor',
  DOOR_COMMAND_RESPONSE: 'albayrak/doors/+/command_response',
  
  // Sunucudan Gönderilenler
  DOOR_COMMAND: 'albayrak/doors/+/command',
  DOOR_CONFIG: 'albayrak/doors/+/config',
  GROUP_COMMAND: 'albayrak/groups/+/command',
  
  // Sistem Topic'leri
  SYSTEM_ALERT: 'albayrak/system/alerts',
  EMERGENCY: 'albayrak/system/emergency'
};

mqttClient.on('connect', () => {
    console.log('✅ MQTT Broker\'a bağlandı.');
    
    // TÜM albayrak topic'lerini dinle
    mqttClient.subscribe('albayrak/#', { qos: 1 }, (err) => {
        if (err) {
            console.log('❌ Abone olamadı:', err);
        } else {
            console.log('📡 Tüm albayrak topic\'leri dinleniyor...');
        }
    });
    
    // Ayrıca ESP'nin gönderdiği spesifik topic'lere de abone ol
    mqttClient.subscribe('albayrak/doors/+/status');
    mqttClient.subscribe('albayrak/doors/+/heartbeat');
    mqttClient.subscribe('albayrak/doors/+/sensor');
    
    console.log('🔍 Debug: Topic subscription tamam');
});

mqttClient.on('message', async (topic, message) => {
    // HER GELEN MESAJI GÖRÜNTÜLE
    console.log(`🔔 MQTT MESAJ ALINDI!`);
    console.log(`   Topic: ${topic}`);
    console.log(`   Message: ${message.toString()}`);
    console.log(`   Length: ${message.length} bytes`);
    
    try {
        const data = JSON.parse(message.toString());
        console.log(`   Parsed JSON:`, JSON.stringify(data, null, 2));
        
        if (topic.includes('/status')) {
            console.log(`   🚪 Kapı durumu işleniyor...`);
            await handleDoorStatus(topic, data);
        } else if (topic.includes('/heartbeat')) {
            console.log(`   💓 Heartbeat işleniyor...`);
            await handleHeartbeat(topic, data);
        } else if (topic.includes('/sensor')) {
            console.log(`   📡 Sensör verisi işleniyor...`);
            await handleSensorData(topic, data);
        }
    } catch (error) {
        console.error('❌ JSON parse hatası:', error.message);
        console.log('   Raw message:', message.toString());
    }
});


// =========================================================
// MQTT MESAJ İŞLEYİCİ FONKSİYONLARI
// =========================================================

async function handleDoorStatus(topic, data) {
    const doorId = data.doorID;
    
    console.log(`🚪 handleDoorStatus: Kapı ${doorId} bağlandı`);
    
    // 1. ÖNCE allDoorStatuses BELLEĞİNİ GÜNCELLE
    if (!allDoorStatuses[doorId]) {
        allDoorStatuses[doorId] = { DoorID: doorId };
        console.log(`🆕 Yeni kapı algılandı: ${doorId}`);
    }
    
    // ESP'den gelen verileri allDoorStatuses'e kaydet
    allDoorStatuses[doorId] = {
        ...allDoorStatuses[doorId],
        DoorID: doorId,
        DoorName: `ESP Kapı ${doorId}`,
        Status: data.status || 'CLOSED',
        Mode: data.mode || 1,
        Speed: data.speed || 50,
        WaitTime: data.waitTime || 5,
        Online: true,  // MQTT'den mesaj geliyorsa KESİNLİKLE online
        LastUpdate: new Date().toISOString(),
        SensorLeft: data.sensorFree || true,
        SensorRight: data.sensorAuthorized || true,
        PassiveState: data.passiveState || 'CLOSED',
        IPAddress: 'ESP8266',
        isESP: true
    };
    
    console.log(`✅ Kapı ${doorId} güncellendi - ONLINE:`, allDoorStatuses[doorId].Online);
    
    // 2. VERİTABANINDA KAPININ VAR OLUP OLMADIĞINI KONTROL ET
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        const doorCheck = await client.query('SELECT doorid FROM doors WHERE doorid = $1', [doorId]);
        
        if (doorCheck.rows.length === 0) {
            // YENİ KAPISI - DATABASE'E EKLE
            console.log(`📝 Database'e yeni kapı ekleniyor: ${doorId}`);
            
            // 2A. KAPIYI DOORS TABLOSUNA EKLE
            await client.query(
                `INSERT INTO doors (
                    doorid, doorname, ipadress, doormodemodeid, 
                    passivestate, heartbeatstatus, lastupdate
                ) VALUES ($1, $2, $3, $4, $5, $6, CURRENT_TIMESTAMP)`,
                [
                    doorId,
                    `ESP Kapı ${doorId}`,
                    'ESP8266',
                    data.mode || 1,
                    data.passiveState || 'CLOSED',
                    true  // heartbeatstatus = true
                ]
            );
            console.log(`✅ Database: Kapı ${doorId} eklendi`);
            
            // 2B. KAPI AYARLARINI EKLE (doorsettings)
            await client.query(
                `INSERT INTO doorsettings (doorsdoorid, speedopen, speedclose, waittime) 
                 VALUES ($1, $2, $3, $4)`,
                [
                    doorId,
                    data.speed || 50,
                    data.speed || 40,  // Kapanma hızı (varsayılan)
                    data.waitTime || 5
                ]
            );
            console.log(`✅ Database: Kapı ${doorId} ayarları eklendi`);
            
            // 2C. SENSÖRLERİ EKLE (doorsensor)
            await client.query(
                `INSERT INTO doorsensor (doorsdoorid, sensorside, sensortype, isenable) 
                 VALUES 
                 ($1, 'İç Taraf', 'Serbest', $2),
                 ($1, 'Dış Taraf', 'Yetkili', $3)`,
                [
                    doorId,
                    data.sensorFree || true,
                    data.sensorAuthorized || true
                ]
            );
            console.log(`✅ Database: Kapı ${doorId} sensörleri eklendi`);
            
            // 2D. SUPERADMIN'E OTOMATİK YETKİ VER (isteğe bağlı)
            try {
                // Tüm SuperAdmin kullanıcıları bul (RoleID = 3)
                const superAdmins = await client.query(
                    'SELECT userid FROM users WHERE rolesroleid = 3'
                );
                
                for (const admin of superAdmins.rows) {
                    await client.query(
                        `INSERT INTO users_doors_permission (doorsdoorid, useruserid, permission) 
                         VALUES ($1, $2, TRUE) 
                         ON CONFLICT (doorsdoorid, useruserid) DO NOTHING`,
                        [doorId, admin.userid]
                    );
                }
                console.log(`✅ Database: SuperAdmin'lere yetki verildi`);
            } catch (permError) {
                console.log(`⚠️  Yetki verme hatası: ${permError.message}`);
                // Kritik değil, devam et
            }
            
            // 2E. LOG KAYDI EKLE
            await client.query(
                `INSERT INTO doorstatuslogs (
                    doorsdoorid, oldstatus, newstatus, timestamp, usersuserid, severity
                ) VALUES ($1, 'Sistem', 'Yeni ESP Kapısı Eklendi', CURRENT_TIMESTAMP, NULL, 'Info')`,
                [doorId]
            );
            
            // 2F. SYSTEM LOG KAYDI
            await client.query(
                `INSERT INTO systemlogs (action, timestamp, severity, usersuserid) 
                 VALUES ($1, CURRENT_TIMESTAMP, 'Info', NULL)`,
                [`YENI_ESP_KAPISI: Kapı ${doorId} otomatik eklendi`]
            );
            
        } else {
            // ⭐⭐⭐ MEVCUT KAPI - SADECE GÜNCELLE ⭐⭐⭐
            console.log(`📝 Database: Mevcut kapı ${doorId} güncelleniyor`);
            
            await client.query(
                `UPDATE doors SET 
                 doormodemodeid = $1,
                 passivestate = $2,
                 heartbeatstatus = TRUE,
                 lastupdate = CURRENT_TIMESTAMP
                 WHERE doorid = $3`,
                [data.mode || 1, data.passiveState || 'CLOSED', doorId]
            );
            
            // Ayarları güncelle
            await client.query(
                `UPDATE doorsettings SET 
                 speedopen = COALESCE($1, speedopen),
                 waittime = COALESCE($2, waittime)
                 WHERE doorsdoorid = $3`,
                [data.speed, data.waitTime, doorId]
            );
        }
        
        await client.query('COMMIT');
        console.log(`✅ Database işlemleri tamamlandı: Kapı ${doorId}`);
        
    } catch (error) {
        await client.query('ROLLBACK');
        console.error(`❌ Database hatası (Kapı ${doorId}):`, error.message);
        
        // Tablo yoksa oluştur (sadece development için)
        if (error.message.includes('relation') && error.message.includes('does not exist')) {
            console.log(`⚠️  Tablo eksik `);
        }
    } finally {
        client.release();
    }
    
    // 3. DURUM LOGU EKLE (sadece status değiştiyse)
    if (data.status && allDoorStatuses[doorId].previousStatus !== data.status) {
        try {
            await pool.query(
                `INSERT INTO doorstatuslogs (doorsdoorid, oldstatus, newstatus, timestamp, usersuserid) 
                 VALUES ($1, $2, $3, CURRENT_TIMESTAMP, NULL)`,
                [doorId, allDoorStatuses[doorId].previousStatus || 'UNKNOWN', data.status]
            );
            
            allDoorStatuses[doorId].previousStatus = data.status;
            
        } catch (logError) {
            console.error(`❌ Durum log hatası:`, logError.message);
        }
    }
}

async function handleHeartbeat(topic, data) {
    const doorId = data.doorID;
    const isAlive = data.alive === true || data.alive === 'true' || data.alive === 1;
    
    console.log(`💓 Heartbeat Kapı ${doorId}:`, isAlive ? 'ALIVE' : 'DEAD');
    
    // allDoorStatuses'i güncelle
    if (allDoorStatuses[doorId]) {
        allDoorStatuses[doorId].Online = isAlive;
        allDoorStatuses[doorId].lastHeartbeat = Date.now();
        allDoorStatuses[doorId].LastUpdate = new Date().toISOString();
    }
    
    // Veritabanını güncelle
    try {
        await pool.query(
            `UPDATE doors SET 
             heartbeatstatus = $1, 
             lastupdate = CURRENT_TIMESTAMP 
             WHERE doorid = $2`,
            [isAlive, doorId]
        );
    } catch (error) {
        console.error(`❌ Heartbeat kayıt hatası:`, error.message);
    }
}

async function handleSensorData(topic, data) {
    const doorId = data.doorID;
    
    console.log(`📡 Sensör verisi Kapı ${doorId}:`, data.sensorType, '=', data.sensorStatus);
    
    // Sensör durumunu güncelle
    if (allDoorStatuses[doorId]) {
        if (data.sensorType === 'free') {
            allDoorStatuses[doorId].SensorLeft = data.sensorStatus;
        } else if (data.sensorType === 'authorized') {
            allDoorStatuses[doorId].SensorRight = data.sensorStatus;
        }
    }
    
    // Sensör logu ekle
    try {
        await pool.query(
            `INSERT INTO systemlogs (action, timestamp, severity, usersuserid) 
             VALUES ($1, CURRENT_TIMESTAMP, 'INFO', NULL)`,
            [`SENSOR_UPDATE: Kapı ${doorId} - ${data.sensorType} = ${data.sensorStatus}`]
        );
    } catch (error) {
        // Tablo yoksa hata verme
    }
}

// Yardımcı fonksiyon
function extractDoorIdFromTopic(topic) {
    const match = topic.match(/albayrak\/doors\/(\d+)\//);
    return match ? parseInt(match[1]) : null;
}

// =========================================================
// MQTT ESP'YE KOMUT GÖNDERME FONKSİYONLARI
// =========================================================
// ESP'ye kapı ayarlarını gönder
function sendDoorCommandToESP(doorId, commandData) {
    const topic = `albayrak/doors/${doorId}/command`;
    const message = JSON.stringify(commandData);
    
    mqttClient.publish(topic, message, { qos: 1, retain: false }, (err) => {
        if (err) {
            console.error(`❌ MQTT Gönderme Hatası (Kapı ${doorId}):`, err);
        } else {
            console.log(`📤 MQTT Komutu Gönderildi: ${topic}`);
            console.log(`   Mesaj:`, commandData);
        }
    });
}

// ESP'ye mod değişikliği komutu gönder
function sendModeChangeToESP(doorId, newMode, additionalSettings = {}) {
    const command = {
        command: "SET_MODE",
        mode: newMode,
        timestamp: Date.now(),
        ...additionalSettings
    };
    
    sendDoorCommandToESP(doorId, command);
}

// ESP'ye ayar güncelleme komutu gönder
function sendSettingsUpdateToESP(doorId, settings) {
    const command = {
        command: "UPDATE_SETTINGS",
        timestamp: Date.now(),
        ...settings
    };
    
    sendDoorCommandToESP(doorId, command);
}

// =========================================================
// 4. API: AUTH
// =========================================================

// --- KAYIT OL (REGISTER) ROTASI ---

app.post(`${API_PREFIX_AUTH}/register`, async (req, res) => {
    const { firstname, surname, email, password } = req.body;
    
    // YENİ EKLENEN: EMAİL FORMAT KONTROLÜ ---
    // Eğer mail formatı bozuksa (örn: "ahmet" yazdıysa) direkt hata dönüyor.
    if (!validateEmail(email)) {
        return res.json({ status: 'error', message: 'Lütfen geçerli bir e-posta adresi giriniz!' });
    }

    // 1. Şifre Politikası Kontrolü (Hata varsa direkt dön)
    const passwordError = checkPasswordPolicy(password);
    if (passwordError) {
        return res.status(400).json({ status: 'error', message: passwordError });
    }

    try {
        // 2. ÖNCE DB KONTROLÜ (Boşuna kod üretmeyelim)
        // Bu mail adresi veritabanında var mı?
        const existing = await pool.query('SELECT * FROM "users" WHERE "email" = $1', [email]);
        
        if (existing.rows.length > 0) {
            // Eğer kullanıcı var VE hesabı onaylıysa -> HATA FIRLAT
            if (existing.rows[0].isverified) {
                return res.json({ status: 'error', message: 'Bu e-posta adresi ile kayıtlı bir kullanıcı zaten var!' });
            }
            
            // Kullanıcı var ama "isverified = FALSE" ise (onaylamamışsa) -> Aşağı devam etsin, kodu tekrar atalım.
        }

        // 3. Kod Üret ve RAM'e Yaz
        const code = generateCode();
        verificationCodes[email] = code;

        // 4. Veritabanı İşlemleri (Insert veya Update)
        if (existing.rows.length > 0) {
            // Kayıt var ama onaysızdı -> Bilgileri güncelle (şifreyi vs. değiştirmiş olabilir)
            await pool.query('UPDATE "users" SET "userfirstname"=$1, "usersurname"=$2, "userpassword"=$3 WHERE "email"=$4', 
            [firstname, surname, password, email]);
        } else {
            // Hiç kayıt yok -> Sıfırdan yeni kayıt oluştur
            await pool.query(
                `INSERT INTO "users" ("userfirstname", "usersurname", "email", "userpassword", "rolesroleid", "status", "isverified", "createdat") 
                 VALUES ($1, $2, $3, $4, 2, 'TRUE', 'FALSE', CURRENT_TIMESTAMP)`,
                [firstname, surname, email, password]
            );
        }

        // 5. Mail Gönder
        const mailOptions = {
            from: 'KAPI SİSTEMİ',
            to: email,
            subject: 'Hesap Doğrulama Kodu',
            text: `Merhaba ${firstname},\n\nKAPI YÖNETİM SİSTEMİNE GİRİŞ İÇİN KODUNUZ: ${code}`
        };

        if (typeof MAIL_TRANSPORTER !== 'undefined') {
            MAIL_TRANSPORTER.sendMail(mailOptions, (err) => {
                if (err) {
                    console.error("Mail Hatası:", err);
                    // Hata olsa bile kayıt yaptık diyelim, kullanıcı tekrar dener
                    return res.json({ status: 'success', message: 'Kayıt alındı ancak mail gönderilemedi. Lütfen tekrar deneyin.' });
                }
                res.json({ status: 'success', message: 'Kayıt başarılı! Doğrulama kodu mailinize gönderildi.' });
            });
        } else {
            console.log("UYARI: Mail ayarları yok. Konsol Kodu: " + code);
            res.json({ status: 'success', message: 'Kayıt başarılı. (Mail ayarı olmadığı için kod konsola yazıldı)' });
        }

    } catch (err) {
        console.error("Kayıt Hatası Detayı:", err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası: ' + err.message });
    }
});

// --- EKSİK OLAN VERIFY (DOĞRULAMA) ROTASI ---
app.post(`${API_PREFIX_AUTH}/verify`, async (req, res) => {
    const { email, code } = req.body; 

    try {
        // Kullanıcı db'de var mı diye bakıyoruz
        const result = await pool.query('SELECT * FROM "users" WHERE "email" = $1', [email]);
        if (result.rows.length === 0) {
            return res.json({ status: 'error', message: 'Kullanıcı bulunamadı.' });
        }

        // RAM'deki kodu kontrol et
        const serverCode = verificationCodes[email];

        // Gelen kod ile RAM'deki kod eşleşiyor mu?
        if (serverCode && String(serverCode) === String(code)) {
            
            // Kod doğruysa hesabı onayla
            await pool.query('UPDATE "users" SET "isverified" = $1 WHERE "email" = $2', ['TRUE', email]);
            
            // İş bittiği için RAM'den silebilirsin kanka yer kaplamasın
            delete verificationCodes[email];
            
            res.json({ status: 'success', message: 'Hesap başarıyla doğrulandı.' });
        } else {
            res.json({ status: 'error', message: 'Hatalı veya süresi dolmuş doğrulama kodu!' });
        }

    } catch (err) {
        console.error("Doğrulama Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası: ' + err.message });
    }
});

//--- ŞİFRE SIFIRLAMA BÖLÜMÜ --- 

// 1. Şifre Sıfırlama Kodu Gönder
app.post(`${API_PREFIX_AUTH}/forgot-password`, async (req, res) => {
    const { email } = req.body;

    try {
        // Kullanıcı var mı bak
        const userCheck = await pool.query('SELECT * FROM "users" WHERE "email" = $1', [email]);
        if (userCheck.rows.length === 0) {
            return res.json({ status: 'error', message: 'Bu mail adresi sistemde kayıtlı değil.' });
        }

        // Kod üret ve RAM'e kaydet
        const code = generateCode();
        verificationCodes[email] = code;

        // Mail at
        const mailOptions = {
            from: 'KAPI SİSTEMİ',
            to: email,
            subject: 'Şifre Sıfırlama Kodu',
            text: `Şifrenizi sıfırlamak için kodunuz: ${code}`
        };

        if (typeof MAIL_TRANSPORTER !== 'undefined') {
            MAIL_TRANSPORTER.sendMail(mailOptions, (err) => {
                if (err) {
                    console.error("Mail Hatası:", err);
                    // Hata olsa bile güvenlik için gönderildi diyelim veya hata dönelim, sana kalmış
                    return res.json({ status: 'error', message: 'Mail gönderilemedi.' });
                }
                res.json({ status: 'success', message: 'Sıfırlama kodu mailinize gönderildi.' });
            });
        } else {
            // Mail ayarı yoksa konsola yaz (Test için)
            console.log(`[TEST] Şifre Sıfırlama Kodu (${email}): ${code}`);
            res.json({ status: 'success', message: 'Kod gönderildi (Konsola bak).' });
        }

    } catch (err) {
        console.error("Forgot Password Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası.' });
    }
});

// 2. Yeni Şifreyi Kaydet
app.post(`${API_PREFIX_AUTH}/reset-password`, async (req, res) => {
    const { email, code, newPassword } = req.body;

    try {
        // RAM'deki kod ile eşleşiyor mu?
        const serverCode = verificationCodes[email];

        if (!serverCode || String(serverCode) !== String(code)) {
            return res.json({ status: 'error', message: 'Hatalı veya süresi dolmuş kod!' });
        }

        // Şifre kurallarına uyuyor mu?
        const passwordError = checkPasswordPolicy(newPassword);
        if (passwordError) {
            return res.json({ status: 'error', message: passwordError });
        }

        // Şifreyi güncelle
        await pool.query('UPDATE "users" SET "userpassword" = $1 WHERE "email" = $2', [newPassword, email]);

        // Kodu sil (tek kullanımlık olsun)
        delete verificationCodes[email];

        res.json({ status: 'success', message: 'Şifreniz başarıyla değiştirildi. Giriş yapabilirsiniz.' });

    } catch (err) {
        console.error("Reset Password Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası.' });
    }
});

app.post(`${API_PREFIX_AUTH}/google`, async (req, res) => {
    const { token } = req.body;
    const googleUser = await verifyGoogleToken(token);
    if (!googleUser) return res.status(401).json({ status: 'error', message: 'Geçersiz Token' });
    const { sub: googleId, email, given_name, family_name } = googleUser;

    try {
        let result = await pool.query('SELECT * FROM "users" WHERE "email" = $1', [email]);
        let user;
        if (result.rows.length > 0) user = result.rows[0];
        else {
            const insertRes = await pool.query(`INSERT INTO "users" ("userfirstname", "usersurname", "email", "isverified", "status", "createdat", "rolesroleid") VALUES ($1, $2, $3, 'TRUE', 'TRUE', CURRENT_TIMESTAMP, 2) RETURNING *`, [given_name, family_name, email]);
            user = insertRes.rows[0];
            await pool.query(`INSERT INTO "userlogins" ("oauthprovider", "oauthid", "usersuserid") VALUES ($1, $2, $3)`, ['Google', googleId, user.userid]);
        }
        const roleName = await getRoleNameById(user.rolesroleid);
        const jwtToken = jwt.sign({ id: user.userid, role: user.rolesroleid }, JWT_SECRET, { expiresIn: '12h' });
        
        res.cookie('session_id', 'active', { httpOnly: true });

        res.json({ status: 'success', token: jwtToken, user: { name: user.userfirstname, role: roleName } });
    } catch (err) { res.status(500).json({ status: 'error' }); }
});

app.post(`${API_PREFIX_AUTH}/login`, async (req, res) => {
    const { email, password } = req.body;
    
    // --- YENİ EKLENEN: Girişte mail formatı kontrolü ---
    if (!validateEmail(email)) {
        return res.status(400).json({ status: 'error', message: 'Geçersiz e-posta formatı!' });
    }

    try {
        const result = await pool.query('SELECT * FROM "users" WHERE "email" = $1', [email]);
        if (result.rows.length === 0) return res.status(401).json({ status: 'error', message: 'Bulunamadı.' });
        const user = result.rows[0];
        if (!user.userpassword || user.userpassword !== password) return res.status(401).json({ status: 'error', message: 'Hatalı şifre.' });
        
        const roleName = await getRoleNameById(user.rolesroleid);
        const jwtToken = jwt.sign({ id: user.userid, role: user.rolesroleid }, JWT_SECRET, { expiresIn: '12h' });

        res.cookie('session_id', 'active', { httpOnly: true });

        res.json({ status: 'success', token: jwtToken, user: { name: user.userfirstname, role: roleName } });
    } catch (err) { res.status(500).json({ status: 'error' }); }
});

app.post(`${API_PREFIX_AUTH}/logout`, (req, res) => {
    res.clearCookie('session_id');
    res.json({ status: 'success', message: 'Çıkış yapıldı.' });
});

app.get(`${API_PREFIX_AUTH}/me`, authenticateToken, async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM "users" WHERE "userid" = $1', [req.user.id]);
        if (result.rows.length === 0) return res.status(404).json({ message: 'User not found' });
        const user = result.rows[0];
        const roleName = await getRoleNameById(user.rolesroleid);
        res.json({ name: user.userfirstname + ' ' + user.usersurname, role: roleName, roleId: user.rolesroleid });
    } catch (err) { res.status(500).send('Error'); }
});

// =========================================================
// 5. API: KAPILAR (DOORS)
// =========================================================


app.get(`${API_PREFIX_DOORS}/status/all`, authenticateToken, async (req, res) => {
    const userId = req.user.id;
    const userRole = req.user.role;

    try {
        let dbResult;
        let doorIdsWithPermission = [];

        // 1. ÖNCE: Kullanıcının erişim yetkisi olan kapıları belirle
        if (userRole === 3) {
            // SuperAdmin: TÜM kapılara erişebilir
            const allDoors = await pool.query('SELECT doorid FROM doors ORDER BY doorid ASC');
            doorIdsWithPermission = allDoors.rows.map(row => row.doorid);
            
            // Ortak Sütunlar
            const selectColumns = `
                SELECT d.doorid, d.doorname, d.ipadress, d.heartbeatstatus,
                       dg.groupname, dm.modename, dm.modeid AS currentmodeid,
                       ds.speedopen, ds.waittime, d.passivestate 
            `;
            
            const querySuper = `
                ${selectColumns}
                FROM doors d
                LEFT JOIN doorgroups dg ON d.doorgroupsgroupid = dg.groupid
                LEFT JOIN doorsettings ds ON ds.doorsdoorid = d.doorid
                LEFT JOIN doormode dm ON d.doormodemodeid = dm.modeid
                WHERE d.doorid = ANY($1::int[])
                ORDER BY d.doorid ASC;
            `;
            
            dbResult = await pool.query(querySuper, [doorIdsWithPermission]);
            
        } else {
            // Normal kullanıcı veya Admin: İZİNLİ olduğu kapılara erişebilir
            const userPermissions = await pool.query(
                'SELECT doorsdoorid FROM users_doors_permission WHERE useruserid = $1 AND permission = TRUE',
                [userId]
            );
            
            doorIdsWithPermission = userPermissions.rows.map(row => row.doorsdoorid);
            
            if (doorIdsWithPermission.length === 0) {
                console.log(`⚠️ Kullanıcı ${userId} için yetkili kapı bulunamadı`);
                return res.json({ doors: [] });
            }
            
            const selectColumns = `
                SELECT d.doorid, d.doorname, d.ipadress, d.heartbeatstatus,
                       dg.groupname, dm.modename, dm.modeid AS currentmodeid,
                       ds.speedopen, ds.waittime, d.passivestate 
            `;
            
            const queryUser = `
                ${selectColumns}
                FROM doors d
                LEFT JOIN doorgroups dg ON d.doorgroupsgroupid = dg.groupid
                LEFT JOIN doorsettings ds ON ds.doorsdoorid = d.doorid
                LEFT JOIN doormode dm ON d.doormodemodeid = dm.modeid
                WHERE d.doorid = ANY($1::int[])
                ORDER BY d.doorid ASC;
            `;
            
            dbResult = await pool.query(queryUser, [doorIdsWithPermission]);
        }

        console.log(`🔍 Kullanıcı ${userId} için ${doorIdsWithPermission.length} kapı yetkisi var`);
        
        // 2. VERİTABANINDAKİ KAPILARI İŞLE
        const doorsWithLogsPromises = dbResult.rows.map(async db => {
            const liveStatus = allDoorStatuses[db.doorid] || {};

            // ESP mi kontrol et
            const isESP = (db.ipadress === 'ESP8266' || liveStatus.isESP === true);

            // Logları getir
            const modeLogs = await getDoorModeLogs(db.doorid);
            const maintLogs = await getMaintenanceLogs(db.doorid);

            // ONLINE DURUMUNU BELİRLE (ÖNEMLİ!)
            // Öncelik sırası: 1) MQTT canlı durumu, 2) Database heartbeat, 3) false
            let onlineStatus;
            if (liveStatus.Online !== undefined) {
                onlineStatus = liveStatus.Online; // MQTT'den gelen canlı durum
            } else if (db.heartbeatstatus !== undefined) {
                onlineStatus = db.heartbeatstatus; // Database'deki heartbeat
            } else {
                onlineStatus = false;
            }

            return {
                doorid: db.doorid, 
                doorname: db.doorname, 
                GroupName: db.groupname,
                // ✅ ONLINE durumu düzeltildi
                online: onlineStatus,
                heartbeatstatus: db.heartbeatstatus,
                isESP: isESP,
                Status: liveStatus.Status || 'CLOSED',
                Mode: liveStatus.Mode || db.currentmodeid,
                Speed: liveStatus.Speed || db.speedopen,
                WaitTime: liveStatus.WaitTime || db.waittime,
                SensorLeft: liveStatus.SensorLeft || 1, 
                SensorRight: liveStatus.SensorRight || 1,
                PassiveState: db.passivestate || 'CLOSED',
                IPAddress: db.ipadress,
                
                ModeLogs: modeLogs, 
                MaintenanceLogs: maintLogs 
            };
        });

        let combinedDoors = await Promise.all(doorsWithLogsPromises);

        // 3. DEBUG İÇİN LOG
        console.log('🔍 API Yanıtı - Kapılar:');
        combinedDoors.forEach(door => {
            console.log(`   - Kapı ${door.doorid}: "${door.doorname}" | ESP: ${door.isESP} | Online: ${door.online} | DB Heartbeat: ${door.heartbeatstatus}`);
        });

        // 4. allDoorStatuses'de olan ama DB'de olmayan ESP kapıları için (sadece SuperAdmin)
        if (userRole === 3) {
            const dbDoorIds = new Set(dbResult.rows.map(door => door.doorid));
            
            for (const doorId in allDoorStatuses) {
                const doorIdNum = parseInt(doorId);
                const espDoor = allDoorStatuses[doorId];
                
                // ESP kapısı var ama DB'de yoksa (henüz kaydedilmemişse)
                if (!dbDoorIds.has(doorIdNum) && espDoor.isESP) {
                    console.log(`🔧 ESP Kapı ${doorId} (DB'de yok) API'ye ekleniyor...`);
                    
                    const modeLogs = await getDoorModeLogs(doorIdNum);
                    const maintLogs = await getMaintenanceLogs(doorIdNum);
                    
                    combinedDoors.push({
                        doorid: doorIdNum,
                        doorname: espDoor.DoorName || `ESP Kapı ${doorId}`,
                        GroupName: null,
                        online: espDoor.Online !== undefined ? espDoor.Online : true,
                        heartbeatstatus: true,
                        isESP: true,
                        Status: espDoor.Status || 'CLOSED',
                        Mode: espDoor.Mode || 1,
                        Speed: espDoor.Speed || 50,
                        WaitTime: espDoor.WaitTime || 5,
                        SensorLeft: espDoor.SensorLeft || 1,
                        SensorRight: espDoor.SensorRight || 1,
                        PassiveState: espDoor.PassiveState || 'CLOSED',
                        IPAddress: 'ESP8266',
                        ModeLogs: modeLogs,
                        MaintenanceLogs: maintLogs
                    });
                }
            }
        }

        // Kapıları sırala
        combinedDoors.sort((a, b) => a.doorid - b.doorid);

        res.json({ 
            status: 'success',
            doors: combinedDoors,
            count: combinedDoors.length
        });

    } catch (err) {
        console.error("❌ Kapı Listeleme Hatası:", err);
        res.status(500).json({ 
            status: 'error', 
            message: 'DB Hatası: ' + err.message 
        });
    }
});

app.put(`${API_PREFIX_DOORS}/:id/settings`, authenticateToken, async (req, res) => {
    const doorId = req.params.id;
    const { Mode, Speed, WaitTime, SensorLeft, SensorRight, PassiveState } = req.body;
    const userId = req.user.id;

    console.log('🚨 MOD DEĞİŞTİRME İSTEĞİ:');
    console.log('- DoorID:', doorId);
    console.log('- Gönderilen Body:', req.body);
    console.log('- UserID:', userId);

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        
        // 1. KAPININ VAR OLUP OLMADIĞINI KONTROL ET
        const doorCheck = await client.query('SELECT doorid FROM doors WHERE doorid = $1', [doorId]);
        if (doorCheck.rows.length === 0) {
            // Kapı yoksa oluştur (ESP kapısı için)
            console.log(`📝 Kapı ${doorId} yok, oluşturuluyor...`);
            await client.query(
                `INSERT INTO doors (doorid, doorname, ipadress, doormodemodeid, passivestate, heartbeatstatus, lastupdate) 
                 VALUES ($1, $2, $3, $4, $5, TRUE, CURRENT_TIMESTAMP)`,
                [doorId, `Kapı ${doorId}`, '192.168.1.100', Mode || 1, PassiveState || 'CLOSED']
            );
        }
        
        // 2. MOD DEĞİŞTİRME İŞLEMİ
        if (Mode !== undefined) {
            console.log(`📝 Door ${doorId} modu ${Mode} olarak güncelleniyor...`);
            
            // Door tablosunu güncelle
            await client.query(
                'UPDATE doors SET doormodemodeid = $1 WHERE doorid = $2', 
                [Mode, doorId]
            );
            console.log(`✅ Door ${doorId} modu güncellendi: ${Mode}`);
            
            // Mod logu ekle
            const modeNames = { 
                1: 'Otomatik Mod', 
                2: 'Manuel Mod', 
                3: 'Serbest Mod', 
                4: 'Pasif Mod', 
                5: 'Test Modu' 
            };
            const modeText = modeNames[Mode] || 'Bilinmiyor';
            
            await client.query(
                `INSERT INTO doorstatuslogs (doorsdoorid, oldstatus, newstatus, timestamp, usersuserid) 
                 VALUES ($1, 'ModeAPI', $2, CURRENT_TIMESTAMP, $3)`, 
                [doorId, modeText, userId]
            );
            console.log(`📝 Door ${doorId} mod logu eklendi: ${modeText}`);
        }
        
        // 3. PASİF DURUMU GÜNCELLE
        if (PassiveState !== undefined) {
            await client.query(
                'UPDATE doors SET passivestate = $1 WHERE doorid = $2', 
                [PassiveState, doorId]
            );
        }
        
        // 4. AYARLARI GÜNCELLE (UPSERT - Varsa güncelle, yoksa ekle)
        if (Speed !== undefined || WaitTime !== undefined) {
            const setQuery = await client.query(
                'SELECT * FROM doorsettings WHERE doorsdoorid = $1', 
                [doorId]
            );
            
            if (setQuery.rows.length === 0) {
                // YOKSA EKLE
                await client.query(
                    'INSERT INTO doorsettings (doorsdoorid, speedopen, waittime) VALUES ($1, $2, $3)', 
                    [doorId, Speed || 50, WaitTime || 5]
                );
                console.log(`✅ Door ${doorId} ayarları eklendi: Speed=${Speed}, Wait=${WaitTime}`);
            } else {
                // VARSA GÜNCELLE
                await client.query(
                    'UPDATE doorsettings SET speedopen = COALESCE($1, speedopen), waittime = COALESCE($2, waittime) WHERE doorsdoorid = $3', 
                    [Speed, WaitTime, doorId]
                );
                console.log(`✅ Door ${doorId} ayarları güncellendi: Speed=${Speed}, Wait=${WaitTime}`);
            }
        }
        
        await client.query('COMMIT');
        console.log(`✅ Tüm işlemler tamamlandı - Door ${doorId}`);

        // 5. MQTT'YE BİLDİR
        const topic = `${MQTT_TOPIC_COMMAND_PREFIX}${doorId}/settings_update`;
        const message = JSON.stringify({ 
            Mode, 
            Speed, 
            WaitTime, 
            SensorLeft, 
            SensorRight, 
            PassiveState 
        });
        
        mqttClient.publish(topic, message, { qos: 1, retain: false });
        console.log(`📤 MQTT mesajı gönderildi: ${topic}`);

        // 6. BELLEĞİ GÜNCELLE
        if (allDoorStatuses[doorId]) {
            allDoorStatuses[doorId] = { 
                ...allDoorStatuses[doorId], 
                Mode, 
                Speed, 
                WaitTime, 
                SensorLeft, 
                SensorRight, 
                PassiveState 
            };
        }

        res.json({ 
            status: 'success', 
            message: 'Ayarlar güncellendi.',
            updatedMode: Mode
        });
        
    } catch (err) {
        await client.query('ROLLBACK');
        console.error("❌ Mod Güncelleme Hatası:", err);
        res.status(500).json({ 
            status: 'error', 
            message: 'Hata: ' + err.message,
            details: err 
        });
    } finally { 
        client.release(); 
    }
});

app.post(`${API_PREFIX_DOORS}/add`, authenticateToken, async (req, res) => {
    if (req.user.role !== 3) {
        return res.status(403).json({ status: 'error', message: 'Yetkisiz işlem! Sadece SuperAdmin kapı ekleyebilir.' });
    }

    const { doorName, ipAddress } = req.body;

    if (!doorName || !ipAddress) {
        return res.status(400).json({ status: 'error', message: 'Kapı adı ve IP adresi zorunludur.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const insertRes = await client.query(
            `INSERT INTO doors ("doorname", "ipadress", "doormodemodeid", "passivestate", "heartbeatstatus", "lastupdate") 
             VALUES ($1, $2, 1, 'CLOSED', '0', CURRENT_TIMESTAMP) 
             RETURNING doorid`,
            [doorName, ipAddress]
        );

        const newDoorId = insertRes.rows[0].doorid;

        await client.query(
            `INSERT INTO doorsettings (doorsdoorid, speedopen, waittime) VALUES ($1, 50, 5)`,
            [newDoorId]
        );

        await client.query(
            `INSERT INTO doorstatuslogs (doorsdoorid, oldstatus, newstatus, timestamp, usersuserid) 
             VALUES ($1, 'Sistem', 'Yeni Kapı Eklendi', CURRENT_TIMESTAMP, $2)`,
            [newDoorId, req.user.id]
        );

        await client.query('COMMIT');
        res.json({ status: 'success', message: 'Yeni kapı başarıyla eklendi.', doorId: newDoorId });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Kapı Ekleme Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası: ' + err.message });
    } finally {
        client.release();
    }
});

// =========================================================
// 6. API: GRUPLAR
// =========================================================

app.post(`${API_PREFIX_GROUPS}/save`, authenticateToken, async (req, res) => {
    const { groupName, doorIds } = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        let groupRes = await client.query('SELECT groupid FROM doorgroups WHERE groupname = $1', [groupName]);
        let groupId;
        if (groupRes.rows.length === 0) {
            const newGrp = await client.query('INSERT INTO doorgroups (groupname) VALUES ($1) RETURNING groupid', [groupName]);
            groupId = newGrp.rows[0].groupid;
        } else {
            groupId = groupRes.rows[0].groupid;
        }
        for (const doorId of doorIds) {
            await client.query('UPDATE doors SET doorgroupsgroupid = $1 WHERE doorid = $2', [groupId, doorId]);
        }
        await client.query('COMMIT');
        res.json({ status: 'success', message: 'Grup güncellendi.' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ status: 'error' });
    } finally { client.release(); }
});

app.post(`${API_PREFIX_GROUPS}/remove-door`, authenticateToken, async (req, res) => {
    const { doorId } = req.body;
    try {
        await pool.query('UPDATE doors SET doorgroupsgroupid = NULL WHERE doorid = $1', [doorId]);
        res.json({ status: 'success' });
    } catch (err) { res.status(500).json({ status: 'error' }); }
});

app.post(`${API_PREFIX_GROUPS}/delete`, authenticateToken, async (req, res) => {
    const { groupName } = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const grp = await client.query('SELECT groupid FROM doorgroups WHERE groupname = $1', [groupName]);
        if (grp.rows.length > 0) {
            const gid = grp.rows[0].groupid;
            await client.query('UPDATE doors SET doorgroupsgroupid = NULL WHERE doorgroupsgroupid = $1', [gid]);
            await client.query('DELETE FROM doorgroups WHERE groupid = $1', [gid]);
        }
        await client.query('COMMIT');
        res.json({ status: 'success' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ status: 'error' });
    } finally { client.release(); }
});

app.post(`${API_PREFIX_GROUPS}/apply-settings`, authenticateToken, async (req, res) => {
    const { groupName, targetMode, settings } = req.body;
    const userId = req.user.id;
    
    const modeNames = { 1: 'Otomatik Mod', 2: 'Manuel Mod', 3: 'Serbest Mod', 4: 'Pasif Mod', 5: 'Test Modu' };
    const newModeText = modeNames[targetMode] || 'Bilinmiyor';

    try {
        const doorsRes = await pool.query(
            `SELECT d.doorid, d.doormodemodeid 
             FROM doors d 
             JOIN doorgroups dg ON d.doorgroupsgroupid = dg.groupid 
             WHERE dg.groupname = $1`, 
            [groupName]
        );
        
        if (doorsRes.rows.length === 0) return res.json({ status: 'error', message: 'Bu grupta kapı yok.' });

        for (const door of doorsRes.rows) {
            const doorId = door.doorid;
            const currentModeID = door.doormodemodeid; 
            const oldModeText = modeNames[currentModeID] || 'Bilinmiyor';

            // 1. Kapı Modunu Güncelle
            await pool.query('UPDATE doors SET doormodemodeid = $1 WHERE doorid = $2', [targetMode, doorId]);
            
            // 2. Log Kaydı
            await pool.query(
                `INSERT INTO doorstatuslogs (doorsdoorid, oldstatus, newstatus, timestamp, usersuserid) 
                 VALUES ($1, $2, $3, CURRENT_TIMESTAMP, $4)`, 
                [doorId, oldModeText, newModeText, userId]
            );

            // =======================================================
            // >>> DÜZELTİLEN KISIM BAŞLANGICI <<<
            // =======================================================
            
            // Hız ve Bekleme Süresi Kontrolü
            // Eğer 'Speed' geldiyse hem open hem close'a uygula.
            // Eğer özel olarak SpeedOpen/Close geldiyse onları kullan.
            const valSpeedOpen = settings.SpeedOpen !== undefined ? settings.SpeedOpen : (settings.Speed !== undefined ? settings.Speed : null);
            const valSpeedClose = settings.SpeedClose !== undefined ? settings.SpeedClose : (settings.Speed !== undefined ? settings.Speed : null);
            const valWaitTime = settings.WaitTime !== undefined ? settings.WaitTime : null;

            if (valSpeedOpen !== null || valSpeedClose !== null || valWaitTime !== null) {
                // Not: Yeni kapı eklenirken varsayılan kayıt oluştuğu için UPDATE yeterlidir.
                // Ancak garanti olsun diye (kayıt silinmişse) UPSERT mantığı (Varsa Update Yoksa Insert) uygulanabilir.
                // Şimdilik sizin yapınıza uygun UPDATE yapıyoruz ama speedclose EKLENDİ.

                await pool.query(
                   `UPDATE doorsettings 
                    SET speedopen = COALESCE($1, speedopen), 
                        speedclose = COALESCE($2, speedclose),  -- BURASI EKLENDİ
                        waittime = COALESCE($3, waittime) 
                    WHERE doorsdoorid = $4`, 
                   [valSpeedOpen, valSpeedClose, valWaitTime, doorId]
                );
            }
            // =======================================================
            // >>> DÜZELTİLEN KISIM BİTİŞİ <<<
            // =======================================================

            const topic = `${MQTT_TOPIC_COMMAND_PREFIX}${doorId}/settings_update`;
            // MQTT Payload'ına da düzgün gitmesi için:
            const payload = { Mode: targetMode, ...settings };
            mqttClient.publish(topic, JSON.stringify(payload), { qos: 1, retain: false });
            
            if (allDoorStatuses[doorId]) { 
                allDoorStatuses[doorId] = { ...allDoorStatuses[doorId], Mode: targetMode, ...settings }; 
            }
        }
        res.json({ status: 'success', message: 'Toplu işlem tamamlandı.' });
    } catch (err) { 
        console.error("Grup Ayar Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası.' }); 
    }
});

app.get(`${API_PREFIX_GROUPS}/:groupName/logs`, authenticateToken, async (req, res) => {
    const { groupName } = req.params;
    try {
        const doorsRes = await pool.query(
            `SELECT d.doorid, d.doorname FROM doors d 
             JOIN doorgroups dg ON d.doorgroupsgroupid = dg.groupid 
             WHERE dg.groupname = $1`, 
            [groupName]
        );
        
        const doorIds = doorsRes.rows.map(r => r.doorid);

        if (doorIds.length === 0) {
            return res.json([]);
        }

        const allLogsPromises = doorIds.map(doorId => getDoorModeLogs(doorId));
        let allLogsArrays = await Promise.all(allLogsPromises);
        
        let combinedLogs = allLogsArrays.flat().map((log, index) => {
             return log;
        });

        combinedLogs.sort((a, b) => new Date(b.Date) - new Date(a.Date));

        res.json(combinedLogs);
    } catch (err) {
        console.error(`Grup ${groupName} logları çekilirken hata:`, err);
        res.status(500).json({ status: 'error', message: 'Sunucu hatası.' });
    }
});


// =========================================================
// 7. API: SCHEDULER (TAKVİM - DB BAĞLANTILI - GÜNCELLENDİ)
// =========================================================

app.post(`${API_PREFIX_SCHED}/add`, authenticateToken, async (req, res) => {
    // 1. 'settings' parametresini de alıyoruz
    const { targetType, targetId, mode, recurrenceType, startTime, endTime, recurrenceValue, settings } = req.body;
    const userId = req.user.id;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        let doorId = null;
        let groupId = null;
        
        // Hedef belirleme (Kapı mı Grup mu?)
        if (targetType === 'door') doorId = parseInt(targetId);
        else if (targetType === 'group') {
            const grpRes = await client.query('SELECT groupid FROM doorgroups WHERE groupname = $1', [targetId]);
            if (grpRes.rows.length > 0) groupId = grpRes.rows[0].groupid;
            else throw new Error('Grup bulunamadı');
        }

        // Tarih ve Saat Hesaplamaları
        let sqlDate = null;     
        let activeDays = null;  
        let timeStart = null;   
        let timeEnd = null;     

        if (recurrenceType === 'none') {
            const startObj = new Date(startTime);
            const endObj = new Date(endTime);
            
            sqlDate = startObj.toISOString().split('T')[0];
            timeStart = startObj.toTimeString().split(' ')[0];
            timeEnd = endObj.toTimeString().split(' ')[0];
        } 
        else if (recurrenceType === 'weekly') {
            activeDays = recurrenceValue; 
            timeStart = startTime; 
            timeEnd = endTime;
        }

        // 2. Gelen Ayarları Hazırla (Boşsa NULL olsun)
        // Frontend'den gelen veriyi güvenli bir şekilde sayıya çeviriyoruz.
        const sOpen = settings && settings.SpeedOpen ? parseInt(settings.SpeedOpen) : null;
        const sClose = settings && settings.SpeedClose ? parseInt(settings.SpeedClose) : null;
        const sWait = settings && settings.WaitTime ? parseInt(settings.WaitTime) : null;

        // 3. SQL Sorgusunu Güncelle (Yeni sütunlar eklendi)
        const queryText = `
            INSERT INTO schedule 
            (schedulename, starttime, endtime, activedays, isactive, specificdate, 
             usersuserid, doorsdoorid, doorgroupsgroupid, doormodemodeid, 
             recurrencetype, TargetSpeedOpen, TargetSpeedClose, TargetWaitTime)
            VALUES ($1, $2, $3, $4, TRUE, $5, 
                    $6, $7, $8, $9, 
                    $10, $11, $12, $13)
            RETURNING scheduleid
        `;
        
        const scheduleName = `${targetType === 'door' ? 'KAPI' : 'GRUP'} - ${mode === 1 ? 'OTO' : 'MOD '+mode}`;

        // 4. Veritabanına Kaydet
        const insertRes = await client.query(queryText, [
            scheduleName, timeStart, timeEnd, activeDays, sqlDate, 
            userId, doorId, groupId, mode, 
            recurrenceType, sOpen, sClose, sWait // Yeni parametreler
        ]);

        await client.query('COMMIT');
        
        res.json({ status: 'success', id: insertRes.rows[0].scheduleid });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Takvim Ekleme Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası.' });
    } finally {
        client.release();
    }
});

app.delete(`${API_PREFIX_SCHED}/delete/:id`, authenticateToken, async (req, res) => {
    const id = req.params.id;
    try {
        await pool.query('DELETE FROM schedule WHERE scheduleid = $1', [id]);
        res.json({ status: 'success' });
    } catch (err) {
        console.error("Takvim Silme Hatası:", err);
        res.status(500).json({ status: 'error' });
    }
});

// =========================================================
// 8. API: MAINTENANCE (BAKIM - DB BAĞLANTILI - GÜNCELLENDİ)
// =========================================================

app.post(`${API_PREFIX_MAINT}/add`, authenticateToken, async (req, res) => {
    const { doorId, person, date, type } = req.body;
    const faultRecordNote = `${person}`; 

    try {
        
        
        // Sadece prosedürü çağırıyoruz, SQL karmaşası yok
    await pool.query('CALL sp_add_maintenance_log($1, $2, $3)', [doorId, person, type]);
        
        res.json({ status: 'success' });
    } catch (err) {
        console.error("Bakım Kaydı Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası.' });
    }
});

// =========================================================
// 10. API: KULLANICI YÖNETİMİ (SÜPER ADMIN ÖZEL)
// =========================================================

// Tüm kullanıcıları listele
app.get('/api/users/list', authenticateToken, async (req, res) => {
    // Sadece Süper Admin (Role ID 3) görebilsin
    if (req.user.role !== 3) {
        return res.status(403).json({ status: 'error', message: 'Yetkisiz Erişim!' });
    }

    try {
        const result = await pool.query(`
            SELECT u.userid, u.userfirstname, u.usersurname, u.email, u.rolesroleid, u.status, r.rolename 
            FROM users u
            LEFT JOIN roles r ON u.rolesroleid = r.roleid
            ORDER BY u.userid ASC
        `);
        res.json({ status: 'success', users: result.rows });
    } catch (err) {
        console.error("Kullanıcı Listesi Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası' });
    }
});

// Kullanıcı Durumunu Değiştir (Aktif/Pasif Yapma)
app.put('/api/users/toggle-status', authenticateToken, async (req, res) => {
    if (req.user.role !== 3) {
        return res.status(403).json({ status: 'error', message: 'Yetkisiz Erişim!' });
    }

    const { targetUserId } = req.body;

    // Kendini pasife almasını engelleyelim
    if (parseInt(targetUserId) === req.user.id) {
        return res.status(400).json({ status: 'error', message: 'Kendi hesabınızı pasife alamazsınız.' });
    }

    try {
        // Mevcut durumu tersine çevir (NOT status)
        await pool.query('UPDATE users SET status = NOT status WHERE userid = $1', [targetUserId]);
        res.json({ status: 'success', message: 'Kullanıcı durumu güncellendi.' });
    } catch (err) {
        console.error("Durum Değiştirme Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası' });
    }
});

// Kullanıcı Rolünü Güncelle
app.put('/api/users/update-role', authenticateToken, async (req, res) => {
    if (req.user.role !== 3) {
        return res.status(403).json({ status: 'error', message: 'Yetkisiz Erişim!' });
    }
    const { targetUserId, newRoleId } = req.body;
    
    if (parseInt(targetUserId) === req.user.id) {
        return res.status(400).json({ status: 'error', message: 'Kendi yetkinizi değiştiremezsiniz.' });
    }
    try {
        await pool.query('UPDATE users SET rolesroleid = $1 WHERE userid = $2', [newRoleId, targetUserId]);
        res.json({ status: 'success', message: 'Kullanıcı yetkisi güncellendi.' });
    } catch (err) {
        console.error("Rol Güncelleme Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Güncelleme hatası' });
    }
});



// =========================================================
// 11. API: KAPI ATAMA (ASSIGNMENTS) 
// =========================================================

// 1. Kapı yetkisi verilebilecek kullanıcıları listele (Sadece User ve Adminler)
app.get('/api/assignments/users', authenticateToken, async (req, res) => {
    if (req.user.role !== 3) return res.sendStatus(403); // Sadece SuperAdmin görebilir

    try {
        // Rolü 1(User) veya 2(Admin) olanları getir, SuperAdmin kendine yetki vermez
        const result = await pool.query(`
            SELECT userid, userfirstname, usersurname, email, rolesroleid 
            FROM users 
            WHERE rolesroleid IN (1, 2) 
            ORDER BY userid ASC
        `);
        
        // Her kullanıcı için kaç kapıya yetkisi var onu da sayalım (Extra özellik)
        const usersWithCounts = await Promise.all(result.rows.map(async (u) => {
            const permCount = await pool.query('SELECT COUNT(*) FROM users_doors_permission WHERE useruserid = $1 AND permission = TRUE', [u.userid]);
            return { ...u, permissionCount: parseInt(permCount.rows[0].count) };
        }));

        res.json({ status: 'success', users: usersWithCounts });
    } catch (err) {
        console.error("Assignment User List Hatası:", err);
        res.status(500).json({ status: 'error' });
    }
});

// 2. Bir kullanıcının yetkili olduğu kapıları getir
app.get('/api/assignments/by-user/:userId', authenticateToken, async (req, res) => {
    if (req.user.role !== 3) return res.sendStatus(403);

    const { userId } = req.params;
    try {
        const result = await pool.query('SELECT doorsdoorid FROM users_doors_permission WHERE useruserid = $1 AND permission = TRUE', [userId]);
        const authorizedDoorIds = result.rows.map(r => r.doorsdoorid);
        res.json({ status: 'success', doorIds: authorizedDoorIds });
    } catch (err) {
        console.error("Yetki Getirme Hatası:", err);
        res.status(500).json({ status: 'error' });
    }
});

// 3. Yetkileri Kaydet (Eskileri Sil -> Yenileri Ekle)
app.post('/api/assignments/save', authenticateToken, async (req, res) => {
    if (req.user.role !== 3) return res.sendStatus(403);

    const { targetUserId, selectedDoorIds } = req.body;
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // A. Önce bu kullanıcıya ait eski tüm yetkileri sil (Temiz sayfa)
        await client.query('DELETE FROM users_doors_permission WHERE useruserid = $1', [targetUserId]);

        // B. Seçilen yeni kapıları tek tek ekle
        if (selectedDoorIds && selectedDoorIds.length > 0) {
            for (const doorId of selectedDoorIds) {
                await client.query(
                    `INSERT INTO users_doors_permission (doorsdoorid, useruserid, permission) 
                     VALUES ($1, $2, TRUE)`,
                    [doorId, targetUserId]
                );
            }
        }

        await client.query('COMMIT');
        res.json({ status: 'success', message: 'Yetkiler veritabanına kaydedildi.' });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Yetki Kayıt Hatası:", err);
        res.status(500).json({ status: 'error', message: 'Veritabanı hatası.' });
    } finally {
        client.release();
    }
});
// =========================================================
// 12. OTOMATİK ZAMANLAYICI (SCHEDULER LOOP)
// =========================================================
setInterval(async () => {
    // Konsol kirliliği olmasın diye her dakika log atmıyoruz.
    // console.log("⏳ Zamanlayıcı Kontrol Ediliyor:", new Date().toLocaleTimeString());

    try {
        // Bekleyen görevleri getir (sp_get_pending_schedules fonksiyonu fixlenmiş olmalı)
        const result = await pool.query('SELECT * FROM sp_get_pending_schedules()');
        
        if (result.rows.length === 0) return;

        console.log(`⏰ GÖREV BULUNDU: ${result.rows.length} adet işlem uygulanıyor...`);

        // Mod İsimleri Sözlüğü (Logda güzel görünsün diye)
        const modeNames = { 1: 'Oto', 2: 'Manuel', 3: 'Serbest', 4: 'Pasif', 5: 'Test' };

        for (const task of result.rows) {
            // SQL'den gelen sütun isimleri küçük harftir
            const { targetdoorid, targetgroupid, targetmodeid, targetspeedopen, targetspeedclose, targetwaittime } = task;

            // 1. MQTT Paketini Hazırla
            let payloadObj = { Mode: targetmodeid };
            if (targetspeedopen !== null) payloadObj.SpeedOpen = targetspeedopen;
            if (targetspeedclose !== null) payloadObj.SpeedClose = targetspeedclose;
            if (targetwaittime !== null) payloadObj.WaitTime = targetwaittime;

            const payloadJSON = JSON.stringify(payloadObj);
            
            // Yeni durumun metin hali (Örn: "Oto")
            const newStatusText = modeNames[targetmodeid] || 'Bilinmiyor';

            // --- YARDIMCI: KAPININ ESKİ DURUMUNU ÖĞREN (Log İçin) ---
            const getOldStatusText = async (doorId) => {
                const res = await pool.query('SELECT doormodemodeid FROM doors WHERE doorid = $1', [doorId]);
                if (res.rows.length > 0) {
                    const oldModeId = res.rows[0].doormodemodeid;
                    return modeNames[oldModeId] || 'Bilinmiyor';
                }
                return 'Bilinmiyor';
            };

            // --- YARDIMCI: AYARLARI GÜNCELLE (Speed/Wait) ---
            const updateDoorSettingsDB = async (doorId) => {
                // Eğer zamanlayıcıda hız ayarı yoksa işlem yapma
                if (targetspeedopen === null && targetspeedclose === null && targetwaittime === null) return;
                
                const checkSettings = await pool.query('SELECT * FROM doorsettings WHERE doorsdoorid = $1', [doorId]);
                
                if (checkSettings.rows.length === 0) {
                    // Kayıt yoksa OLUŞTUR
                    await pool.query(
                        'INSERT INTO doorsettings (doorsdoorid, speedopen, speedclose, waittime) VALUES ($1, $2, $3, $4)', 
                        [doorId, targetspeedopen || 50, targetspeedclose || 50, targetwaittime || 5]
                    );
                } else {
                    // Kayıt varsa GÜNCELLE
                    await pool.query(`
                        UPDATE doorsettings 
                        SET speedopen = COALESCE($1, speedopen), 
                            speedclose = COALESCE($2, speedclose),
                            waittime = COALESCE($3, waittime) 
                        WHERE doorsdoorid = $4`, 
                        [targetspeedopen, targetspeedclose, targetwaittime, doorId]);
                }
            };

            // --- YARDIMCI: LOG AT ---
            const insertSystemLog = async (doorId, oldTxt, newTxt) => {
                await pool.query(
                    `INSERT INTO doorstatuslogs (doorsdoorid, oldstatus, newstatus, timestamp, usersuserid, severity) 
                     VALUES ($1, $2, $3, CURRENT_TIMESTAMP, NULL, 'Info')`, 
                    [doorId, oldTxt, newTxt] 
                );
            };

            // ===========================================
            // SENARYO A: TEK KAPI
            // ===========================================
            if (targetdoorid) {
                // 1. İşlemden önce ESKİ durumu öğren
                const oldStatusText = await getOldStatusText(targetdoorid);

                // 2. MQTT ile cihaza komut gönder
                const topic = `${MQTT_TOPIC_COMMAND_PREFIX}${targetdoorid}/settings_update`;
                mqttClient.publish(topic, payloadJSON, { qos: 1, retain: false });
                
                // 3. Veritabanında Modu Güncelle
                await pool.query('UPDATE doors SET doormodemodeid = $1 WHERE doorid = $2', [targetmodeid, targetdoorid]);
                
                // 4. Veritabanında Ayarları (Hız/Süre) Güncelle
                await updateDoorSettingsDB(targetdoorid);
                
                // 5. Log Kaydı At (Gerçek Eski Durum -> Yeni Durum)
                await insertSystemLog(targetdoorid, oldStatusText, newStatusText);
                
                console.log(` -> Kapı ${targetdoorid} güncellendi: ${oldStatusText} > ${newStatusText}`);
            }

            // ===========================================
            // SENARYO B: GRUP
            // ===========================================
            else if (targetgroupid) {
                const groupDoors = await pool.query('SELECT doorid FROM doors WHERE doorgroupsgroupid = $1', [targetgroupid]);
                
                for (const d of groupDoors.rows) {
                    // Her kapının eski durumu farklı olabilir, döngü içinde çekiyoruz
                    const oldStatusText = await getOldStatusText(d.doorid);

                    // MQTT
                    const topic = `${MQTT_TOPIC_COMMAND_PREFIX}${d.doorid}/settings_update`;
                    mqttClient.publish(topic, payloadJSON);
                    
                    // DB Güncellemeleri
                    await pool.query('UPDATE doors SET doormodemodeid = $1 WHERE doorid = $2', [targetmodeid, d.doorid]);
                    await updateDoorSettingsDB(d.doorid);
                    
                    // Log
                    await insertSystemLog(d.doorid, oldStatusText, newStatusText);
                }
                console.log(` -> Grup ${targetgroupid} güncellendi.`);
            }
        }

    } catch (err) {
        console.error("❌ Zamanlayıcı Hatası:", err.message);
    }
}, 60000);

// =========================================================
// SERVER BAŞLANGIÇ KONTROLLERİ
// =========================================================
async function initializeDatabase() {
    console.log('🔍 Veritabanı başlangıç kontrolleri yapılıyor...');   
    try {
        // 1. ROLLER KONTROLÜ
        const rolesCheck = await pool.query('SELECT COUNT(*) FROM roles');
        if (rolesCheck.rows[0].count == 0) {
            console.log('⚙️  Roller tablosu boş, örnek veriler ekleniyor...');
            await pool.query(`
                INSERT INTO Roles (RoleName) VALUES 
                ('User'), ('Admin'), ('SuperAdmin'), ('TechnicalStaff');
            `);
        }

        // 2. MODLAR KONTROLÜ
        const modesCheck = await pool.query('SELECT COUNT(*) FROM doormode');
        if (modesCheck.rows[0].count == 0) {
            console.log('⚙️  Kapı modları boş, örnek veriler ekleniyor...');
            await pool.query(`
                INSERT INTO DoorMode (ModeName) VALUES 
                ('Oto'), ('Manuel'), ('Serbest'), ('Pasif'), ('Test');
            `);
        }

        // 3. VARSYALAN KAPILAR KONTROLÜ (ESKİ VERİLERİ TEMİZLEMEYECEK)
        const doorsCheck = await pool.query('SELECT COUNT(*) FROM doors');
        console.log(`📊 Veritabanında ${doorsCheck.rows[0].count} kapı bulunuyor`);

        // 4. SUPERADMIN KONTROLÜ
        const superAdminCheck = await pool.query(
            'SELECT COUNT(*) FROM users WHERE rolesroleid = 3 AND email = $1',
            ['sukru@aldoor.com']
        );
        
        if (superAdminCheck.rows[0].count == 0) {
            console.log('⚙️  SuperAdmin kullanıcısı ekleniyor...');
            await pool.query(`
                INSERT INTO Users (UserFirstname, UserSurname, Email, UserPassword, RolesRoleID, IsVerified, Status) 
                VALUES ('Şükrü', 'Görgülü', 'sukru@aldoor.com', '1234', 3, TRUE, TRUE)
                ON CONFLICT (email) DO NOTHING;
            `);
        }

        console.log('✅ Veritabanı başlangıç kontrolleri tamamlandı');

    } catch (error) {
        console.error('❌ Veritabanı başlangıç hatası:', error.message);
    }
}

// =========================================================
// 9. BAŞLAT
// =========================================================
app.listen(PORT, async () => {
    console.log(`🚀 Sunucu çalışıyor: http://localhost:${PORT}`);
    
    try {
        // Veritabanı bağlantısını test et
        const dbTest = await pool.query('SELECT NOW()');
        console.log("✅ Veritabanı Bağlantısı Başarılı!");
        
        // Başlangıç kontrollerini çalıştır
        await initializeDatabase();
        
        // Tüm kapıları kontrol et
        const doors = await pool.query('SELECT doorid, doorname, ipadress, heartbeatstatus FROM doors ORDER BY doorid');
        console.log(`📊 Veritabanında ${doors.rows.length} kapı mevcut:`);
        doors.rows.forEach(door => {
            console.log(`   - Kapı ${door.doorid}: "${door.doorname}" (IP: ${door.ipadress}, Online: ${door.heartbeatstatus})`);
        });
        
    } catch (err) {
        console.error("❌ Veritabanı Bağlantı Hatası:", err.message);
    }
});