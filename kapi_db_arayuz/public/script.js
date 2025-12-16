  // --- Ortak / global ---
    const API_BASE_URL = window.location.origin;
    const DOOR_MODES = {1:'Otomatik Mod',2:'Manuel Mod',3:'Serbest Mod',4:'Pasif Mod',5:'Test Modu'};
    // GÜNCELLEME: TechnicalStaff buradan kaldırıldı.
    const AUTH_LEVELS = { 'SuperAdmin':3,'Admin':2,'User':1 ,'TechnicalStaff':4 };
    
    // Varsayılan yetki 0 (TechnicalStaff/Visitor) veya null olmalı
    let currentRoleID = 0; 
    let currentUserName = null; // Veri gelene kadar null
    let currentUserRoleName = null; 
    let globalDoorsData = []; // Demo veri yok, API'den dolacak
    let currentSelectedGroup = null;
    let tempEmail = ''; // kayıt/reset için

    // --- TÜRKÇE KARAKTER DÜZELTME YARDIMCISI (GLOBAL) ---
    function trToEn(text) {
        if (!text) return "";
        const charMap = {
            'ç': 'c', 'Ç': 'C', 'ğ': 'g', 'Ğ': 'G',
            'ı': 'i', 'I': 'I', 'İ': 'I', 'i': 'i',
            'ö': 'o', 'Ö': 'O', 'ş': 's', 'Ş': 'S',
            'ü': 'u', 'Ü': 'U'
        };
        return String(text).replace(/[çÇğĞıİöÖşŞüÜ]/g, (s) => charMap[s] || s);
    }


async function fetchUserData() {
    try {
        const token = sessionStorage.getItem('token'); 
        if (!token) throw new Error("No token found");

        const res = await fetch(`${API_BASE_URL}/api/auth/me`, {
            method: 'GET',
            headers: { 'Authorization': 'Bearer ' + token }
        });

        if (res.ok) {
            const data = await res.json();
            currentUserName = data.name;
            // Ham rol ismini alıyoruz (örn: 'user', 'USER', 'Admin' vs.)
            const rawRole = data.role; 

            // --- HARF DÜZELTME MEKANİZMASI ---
            // İlk harfi büyüt, gerisini küçült (örn: 'user' -> 'User')
            let normalizedRole = rawRole.charAt(0).toUpperCase() + rawRole.slice(1).toLowerCase();
            
            // Özel durumlar (Bitişik yazılanlar vs.)
            if(normalizedRole === 'Superadmin') normalizedRole = 'SuperAdmin';
            if(normalizedRole === 'Technicalstaff') normalizedRole = 'TechnicalStaff';

            currentUserRoleName = normalizedRole; // Ekrana düzgün yazsın
            currentRoleID = AUTH_LEVELS[normalizedRole] || 0; 
            
            console.log(`Rol Algılandı: ${rawRole} -> Çevrildi: ${normalizedRole} (ID: ${currentRoleID})`);

            updateHeaderInfo(); 
            updateSidebarVisibility(); // Menüyü tekrar çizdir
            checkAdminButtonVisibility();

        } else {
            doSignOut();
        }
    } catch (err) {
        console.error("Kullanıcı verisi alınamadı", err);
        currentRoleID = 0; 
        doSignOut(); 
    }
}

// *** DEĞİŞİKLİK BURADA: localStorage -> sessionStorage ***
async function fetchDoorsData() {
    try {
        console.log("📡 Sunucudan kapı verileri isteniyor...");
        
        const token = sessionStorage.getItem('token');
        if(!token) return doSignOut();

        const res = await fetch(`${API_BASE_URL}/api/doors/status/all`, {
             headers: { 'Authorization': 'Bearer ' + token }
        });
        
        if (!res.ok) {
            throw new Error(`HTTP Hatası: ${res.status}`);
        }

        const rawData = await res.json();
        const doorsArray = rawData.doors || rawData;

        console.log("📦 Sunucudan Gelen Ham Veri:", rawData);

        // --- YENİ VE KESİN ÇÖZÜM: HEARTBEAT ÜZERİNDEN ---
        globalDoorsData = doorsArray.map(d => {
            // CRITICAL: Tüm kapılar için aynı mantık
            // 1. Önce heartbeatstatus'e bak (ESP ve DB kapıları için)
            // 2. Sonra onlinedb'ye bak
            // 3. Sonra online alanına bak
            
            let isOnline = false;
            
            // DEBUG: Server'dan gelen tüm online bilgilerini logla
            console.log(`🔍 Kapı ${d.doorid || d.DoorID}:`, {
                heartbeatstatus: d.heartbeatstatus,
                onlinedb: d.onlinedb,
                online: d.online,
                doorname: d.doorname || d.DoorName
            });
            
            // 1. HEARTBEATSTATUS (Öncelikli)
            if (d.heartbeatstatus !== undefined) {
                isOnline = d.heartbeatstatus === true || d.heartbeatstatus === 1;
                console.log(`✅ Kapı ${d.doorid || d.DoorID}: heartbeatstatus = ${d.heartbeatstatus} → online = ${isOnline}`);
            }
            // 2. ONLINEDB (Database'den)
            else if (d.onlinedb !== undefined) {
                isOnline = d.onlinedb === true || d.onlinedb === 1;
                console.log(`✅ Kapı ${d.doorid || d.DoorID}: onlinedb = ${d.onlinedb} → online = ${isOnline}`);
            }
            // 3. ONLINE (Direkt alan)
            else if (d.online !== undefined) {
                isOnline = d.online === true || d.online === 1;
                console.log(`✅ Kapı ${d.doorid || d.DoorID}: online = ${d.online} → online = ${isOnline}`);
            }
            // 4. HİÇBİRİ YOKSA: Varsayılan false
            else {
                console.log(`⚠️  Kapı ${d.doorid || d.DoorID}: Hiçbir online bilgisi yok, false varsayılıyor`);
            }

            return {
                DoorID: d.doorid || d.DoorID,
                DoorName: d.doorname || d.DoorName || 'İsimsiz Kapı',
                GroupName: (d.GroupName && d.GroupName !== 'null') ? d.GroupName : (d.groupname || 'Genel'),
                Mode: d.doormodemodeid || d.DoorModeModeID || d.Mode || d.currentmodeid || 1,
                Online: isOnline, // ✅ HEARTBEAT ÜZERİNDEN
                OpenSpeed: d.speedopen || d.Speed || d.SpeedOpen || 50,
                CloseSpeed: d.speedclose || d.SpeedClose || 50,
                WaitTime: d.waittime || d.WaitTime || 5,
                Access: d.Access || { EntryFree: true, EntryAuth: true, ExitFree: true, ExitAuth: true },
                MaintenanceLogs: d.MaintenanceLogs || [],
                ModeLogs: d.ModeLogs || [],
                PassiveState: d.PassiveState || 'CLOSED',
                TestCycle: d.TestCycle || { OpenTime: 5, CloseTime: 5 },
                
                // YENİ EKLENDİ: Gerçek verileri de kaydet
                RealData: {
                    speedopen: d.speedopen,
                    speedclose: d.speedclose,
                    waittime: d.waittime,
                    mode: d.doormodemodeid || d.mode,
                    status: d.status,
                    sensorLeft: d.SensorLeft,
                    sensorRight: d.SensorRight,
                    passiveState: d.PassiveState
                }
            };
        });
        
        console.log("✅ Frontend Kapıları:", globalDoorsData.map(d => ({
            id: d.DoorID,
            name: d.DoorName,
            mode: d.Mode,
            online: d.Online,
            speed: d.OpenSpeed,
            wait: d.WaitTime
        })));
        
        // ✅ GÜNCELLEME SONRASI ZORLA RENDER
        if (typeof updateAllDoorStatuses === 'function') {
            updateAllDoorStatuses();
        }
        
        // ✅ DOOR MANAGEMENT PANEL'İNİ DE GÜNCELLE
        if (document.getElementById('door-management-panel')?.style.display === 'block') {
            updateMgmtTargetSelect();
        }

        return globalDoorsData;

    } catch (err) {
        console.error("❌ Kapı verileri çekilemedi:", err);
        return [];
    }
}
        
    function getLocalISOString(){
        const now=new Date(); now.setMinutes(now.getMinutes()-now.getTimezoneOffset()); return now.toISOString().slice(0,16);
    }

    function showIfExists(id, display){
        const el = document.getElementById(id);
        if(el) el.style.display = display || 'block';
    }
    function hideIfExists(id){
        const el = document.getElementById(id);
        if(el) el.style.display = 'none';
    }

    function switchPanel(panelName) {
    // ============================================================
    // 1. LAYOUT YÖNETİMİ (Giriş Ekranı mı? Uygulama mı?)
    // ============================================================
    
    // Herkese açık (Auth) sayfalar listesi
    const authPanels = ["login", "register", "verify", "forgot", "reset"];
    
    // HTML'deki Ana Kapsayıcılar
    const authContainer = document.getElementById('auth-wrapper-container');
    const appLayout = document.getElementById('main-app-layout');
    const logModal = document.getElementById('log-modal');

    // Açık modalları kapat
    if (logModal) logModal.style.display = 'none';
    if (typeof closeAddDoorModal === 'function') closeAddDoorModal(); 

    // --- SENARYO A: GİRİŞ/KAYIT EKRANLARI İSTENİYORSA ---
    if (authPanels.includes(panelName)) {
        // Uygulama arayüzünü (Sidebar + Content) tamamen gizle
        if (appLayout) appLayout.style.display = 'none';
        
        // Auth kapsayıcısını aç
        if (authContainer) authContainer.style.display = 'block';

        // Tüm auth alt panellerini (login, register vb.) gizle
        document.querySelectorAll('.auth-wrapper').forEach(el => el.style.display = 'none');

        // Sadece istenen auth panelini aç
        const target = document.getElementById(`panel-${panelName}`);
        if (target) target.style.display = "flex";
        
        return; // İşlem bitti, fonksiyondan çık.
    }

    // --- SENARYO B: UYGULAMA İÇİ PANELLER İSTENİYORSA ---
    
    // Auth ekranını gizle, Ana Uygulamayı (Sidebar + Content) aç
    if (authContainer) authContainer.style.display = 'none';
    if (appLayout) appLayout.style.display = 'flex'; 

    // Sidebar'daki butonları kullanıcının yetkisine göre güncelle
    if (typeof updateSidebarVisibility === "function") {
        updateSidebarVisibility();
    }

    // ============================================================
    // 2. ROL TABANLI ERİŞİM KONTROLÜ (RBAC)
    // ============================================================
    // currentRoleID: SuperAdmin(3), Admin(2), User(1), TechnicalStaff(4)

    // --- KURAL 1: TEKNİK PERSONEL (ID: 4) ---
    // Teknik personel SADECE 'maintenance' görebilir.
    // Başka bir panele erişmeye çalışırsa zorla 'maintenance' paneline atılır.
    if (currentRoleID === 4) {
        if (panelName !== 'maintenance') {
            return switchPanel('maintenance');
        }
    }

    // --- KURAL 2: DİĞER ROLLERİN KISITLAMALARI ---
    
    // SuperAdmin (3) değilse -> Dashboard YASAK
    if (panelName === 'dashboard' && currentRoleID < 3) {
        return switchPanel('doors'); 
    }

    // Admin (2) veya SuperAdmin (3) değilse -> Takvimleme YASAK
    if (panelName === 'scheduler' && currentRoleID < 2) {
        return switchPanel('doors');
    }

    // SuperAdmin (3) değilse -> Gruplar YASAK
    if (panelName === 'groups' && currentRoleID !== 3) {
        return switchPanel('doors');
    }

    // SuperAdmin (3) veya Teknik Personel (4) değilse -> Bakım YASAK
    if (panelName === 'maintenance' && currentRoleID !== 3 && currentRoleID !== 4) {
        return switchPanel('doors');
    }

    // SuperAdmin (3) değilse -> Kullanıcılar (Users) YASAK
    if (panelName === 'users' && currentRoleID !== 3) {
        return switchPanel('doors');
    }

    // ============================================================
    // 3. İÇERİK DEĞİŞTİRME (Sadece sağ taraf değişecek)
    // ============================================================

    // Önce içerik alanındaki TÜM panelleri gizle
    const contentPanels = [
        'dashboard-panel', 
        'door-management-panel', 
        'scheduler-panel', 
        'group-management-panel', 
        'maintenance-panel',
        'users-panel',// Yeni eklenen panel
        'assignments-panel'
    ];
    
    contentPanels.forEach(id => {
        const el = document.getElementById(id);
        if(el) el.style.display = 'none';
    });

    // İstenen paneli aç ve ilgili verileri yükle
    if (panelName === 'dashboard') {
        showIfExists('dashboard-panel', 'block');
        fetchDoorsData();
    } 
    else if (panelName === 'doors') {
        showIfExists('door-management-panel', 'block');
        if (typeof updateMgmtTargetSelect === 'function') updateMgmtTargetSelect();
        fetchDoorsData();
    }
    else if (panelName === 'scheduler') {
        showIfExists('scheduler-panel', 'block');
        if (typeof updateTargetSelect === 'function') updateTargetSelect();
        if (typeof updateSchedulerSettingsUI === 'function') updateSchedulerSettingsUI();
        
        const minTime = getLocalISOString();
        const schedStart = document.getElementById('sched-start');
        if (schedStart) schedStart.min = minTime;
        
        if(globalDoorsData.length === 0) fetchDoorsData();
    }
    else if (panelName === 'groups') {
        showIfExists('group-management-panel', 'block');
        fetchDoorsData().then(() => {
            if (typeof renderGroupManagementUI === 'function') renderGroupManagementUI();
        });
    }
    else if (panelName === 'maintenance') {
        showIfExists('maintenance-panel', 'block');
        fetchDoorsData().then(() => {
            if (typeof renderMaintenancePanel === 'function') renderMaintenancePanel();
        });
    }
    else if (panelName === 'users') {
        showIfExists('users-panel', 'block');
        // Kullanıcı verilerini çeken fonksiyon (önceki adımda eklemiştik)
        if (typeof fetchUsersData === 'function') fetchUsersData();
    }
    else if (panelName === 'assignments') {
        showIfExists('assignments-panel', 'block');
        fetchAssignableUsers(); // Kullanıcıları doldur
        // Kapıları da tazeleyelim ki liste güncel olsun
        if(globalDoorsData.length === 0) fetchDoorsData(); 
    }
}

// Sidebar'daki linkleri yetkiye göre göster/gizle
function updateSidebarVisibility() {
    // HTML'deki Sidebar Butonlarının ID'leri
    const btnDash = document.getElementById('nav-btn-dashboard');
    const btnDoors = document.getElementById('nav-btn-doors');
    const btnSched = document.getElementById('nav-btn-scheduler');
    const btnGroups = document.getElementById('nav-btn-groups');
    const btnMaint = document.getElementById('nav-btn-maintenance');
    const btnUsers = document.getElementById('nav-btn-users'); // <-- YENİ EKLENDİ
    const btnAssignments = document.getElementById('nav-btn-assignments'); // <-- ID'yi seç

    // Sidebar kullanıcı bilgisini güncelle
    const userLabel = document.getElementById('sidebar-user-name');
    const roleLabel = document.getElementById('sidebar-user-role');
    if(userLabel) userLabel.innerText = currentUserName || 'Kullanıcı';
    if(roleLabel) roleLabel.innerText = currentUserRoleName || 'Yetkisiz';

    // 1. Önce Hepsini Gizle (Temizlik)
    // Listeye btnUsers da eklendi
    [btnDash, btnDoors, btnSched, btnGroups, btnMaint, btnUsers, btnAssignments].forEach(btn => { // btnAssignments ekle
    if(btn) btn.style.display = 'none';
    });

    // 2. Yetkiye Göre Aç

    // --- ÖZEL DURUM: TEKNİK PERSONEL (ID: 4) ---
    // Sadece Bakım butonunu görür, başka hiçbir şeyi görmez.
    if (currentRoleID === 4) {
        if(btnMaint) btnMaint.style.display = 'flex'; 
        return; // Fonksiyondan çık, diğer kontrolleri yapma.
    }

    // --- STANDART HİYERARŞİ (ID: 1, 2, 3) ---

    // User(1), Admin(2), SuperAdmin(3) -> Kapıları Görür
    if (currentRoleID >= 1 && btnDoors) {
        btnDoors.style.display = 'flex';
    }

    // Admin(2) ve SuperAdmin(3) -> Takvimlemeyi Görür
    if (currentRoleID >= 2 && btnSched) {
        btnSched.style.display = 'flex';
    }

    // Sadece SuperAdmin(3) -> Dashboard, Gruplar, Bakım ve Kullanıcıları Görür
    if (currentRoleID === 3) {
        if(btnDash) btnDash.style.display = 'flex';
        if(btnGroups) btnGroups.style.display = 'flex';
        if(btnMaint) btnMaint.style.display = 'flex';
        if(btnUsers) btnUsers.style.display = 'flex'; 
        if(btnAssignments) btnAssignments.style.display = 'flex';// <-- YENİ: Sadece SuperAdmin
    }
}


    function updateHeaderInfo(){
        const displayName = currentUserName || 'Ziyaretçi';
        const displayRole = currentUserRoleName || 'Misafir'; 

        const htmlContent = `
            <span>
                <i class="fas fa-user-circle"></i> 
                <strong style="color:var(--neon-blue)">${displayName}</strong>
            </span>
            <span style="background:rgba(255,255,255,0.06); padding:6px 10px; border-radius:6px; font-size:0.85rem; margin-left:8px;">
                ${displayRole}
            </span>`;

        ['header-info-dashboard','header-info-doors','header-info-scheduler','header-info-groups','header-info-maintenance', 'header-info-users'].forEach(id => {
            const el = document.getElementById(id); 
            if(el) el.innerHTML = htmlContent;
        });
    }

    // *** DEĞİŞİKLİK BURADA: localStorage -> sessionStorage ***
    async function handleLogin(){
        const email = document.getElementById('login-email').value;
        const password = document.getElementById('login-password').value;
        
        if(!email || !password) return alert("E-posta ve şifre girin.");

        try{
            const res = await fetch(`${API_BASE_URL}/api/auth/login`, {
                method: 'POST',  
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            
            const data = await res.json();
            
            if(data.status === 'success'){
                if(data.token) {
                    sessionStorage.setItem('token', data.token);
                    console.log("✔️ Yeni Token Başarıyla sessionStorage'a kaydedildi.");
                }

                alert("Giriş Başarılı!");

                if (data.user) {
                    currentUserName = data.user.name;
                    currentUserRoleName = data.user.role; 
                    currentRoleID = AUTH_LEVELS[currentUserRoleName] || 0; 

                    updateHeaderInfo(); 
                    checkAdminButtonVisibility(); 
                } else {
                    await fetchUserData(); 
                }

                switchPanel('dashboard');
                fetchDoorsData(); 

            } else {
                alert(data.message || 'Giriş başarısız. Bilgileri kontrol edin.');
            }

        } catch(err){
            console.error("❌ Login Hatası:", err); 
            alert("Sunucuya bağlanılamadı.");
        }
    }

    async function handleRegister(){
        const firstname = document.getElementById('reg-name').value.trim();
        const surname = document.getElementById('reg-surname').value.trim();
        const email = document.getElementById('reg-email').value.trim();
        const password = document.getElementById('reg-pass').value;

        if(!firstname || !surname || !email || !password) {
            return alert("Lütfen ad, soyad, e-posta ve şifre alanlarını eksiksiz doldurun.");
        }

        try{
            const res = await fetch(`${API_BASE_URL}/api/auth/register`, {
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ firstname, surname, email, password })
            });
            
            const data = await res.json();
            
            if(data.status === 'success'){
                tempEmail = email; 
                alert("Kayıt başarılı! E-posta adresinize gelen doğrulama kodunu giriniz.");
                switchPanel('verify');
            } else {
                alert(data.message || 'Kayıt işlemi başarısız oldu.');
            }
        } catch(err){ 
            console.error("Kayıt Hatası:", err); 
            alert("Sunucuya bağlanılamadı. Lütfen daha sonra tekrar deneyin."); 
        }
    }

    async function handleVerify(){
        const code = document.getElementById('verify-code').value.trim();

        if(!code) return alert("Lütfen doğrulama kodunu giriniz.");

        if(!tempEmail) {
            alert("Oturum süresi doldu veya sayfa yenilendi. Lütfen tekrar kayıt olun.");
            switchPanel('register');
            return;
        }

        try{
            const res = await fetch(`${API_BASE_URL}/api/auth/verify`, {
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: tempEmail, code })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert("Hesap başarıyla doğrulandı! Giriş yapabilirsiniz.");
                tempEmail = ''; 
                switchPanel('login');
            } else {
                alert(data.message || 'Doğrulama başarısız. Kodu kontrol edin.');
            }
        } catch(err){ 
            console.error("Verify Hatası:", err); 
            alert("Sunucuya erişilemedi. Lütfen daha sonra tekrar deneyin."); 
        }
    }

    async function handleForgot(){
        const email = document.getElementById('forgot-email').value;
        if(!email) return alert("E-posta girin.");

        try{
            const res = await fetch(`${API_BASE_URL}/api/auth/forgot-password`, {
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });

            const data = await res.json();

            if(data.status === 'success'){
                tempEmail = email; 
                alert("Sıfırlama kodu mailinize gönderildi.");
                switchPanel('reset');
            } 
            else {
                alert(data.message || 'İşlem başarısız.');
            }
        } catch(err){ 
            console.error("Forgot Password Hatası:", err); 
            alert("Sunucu hatası."); 
        }
    }

    async function handleReset(){
        const code = document.getElementById('reset-code').value;
        const newPassword = document.getElementById('reset-pass').value;

        if(!code || !newPassword) return alert("Lütfen kod ve yeni şifre alanlarını doldurun.");

        if (!tempEmail) {
            alert("Oturum süresi doldu. Lütfen 'Şifremi Unuttum' işlemini baştan başlatın.");
            switchPanel('forgot'); 
            return;
        }

        try{
            const res = await fetch(`${API_BASE_URL}/api/auth/reset-password`, {
                method: 'POST', 
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email: tempEmail, code, newPassword })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert("Şifreniz başarıyla değiştirildi! Yeni şifrenizle giriş yapabilirsiniz.");
                tempEmail = ''; 
                switchPanel('login');
            } 
            else {
                alert(data.message || 'Şifre sıfırlama başarısız. Kodu kontrol edin.');
            }
        } catch(err){ 
            console.error("Reset Password Hatası:", err); 
            alert("Sunucu hatası."); 
        }
    }


    function doSignOut(){ 
        sessionStorage.removeItem('token');
        window.location.reload(); 
    }

    // Settings panel HTML (PRO fonksiyonu)
    function getSettingsPanelHTML(door){
        const mode = parseInt(door.Mode);
        const id = door.DoorID; 

        // HTML KODUNU STRING OLARAK HAZIRLIYORUZ (Backtick kullanarak)
        let html = `<div class="settings-panel">`;

        switch(mode){
            case 1: // OTOMATİK MOD
                html += `
                <strong style="display:block; text-align:center; margin-bottom:5px; color:var(--neon-blue);">OTOMATİK AYARLAR</strong>
                <div style="display:flex; gap:5px;">
                    <div style="flex:1">
                        <label style="font-size:0.7rem; color:var(--neon-blue);">Açma Hızı</label>
                        <input type="number" id="auto-open-${id}" value="${door.OpenSpeed}" min="10" max="100" style="padding:6px;" />
                    </div>
                    <div style="flex:1">
                        <label style="font-size:0.7rem; color:var(--neon-blue);">Kapama Hızı</label>
                        <input type="number" id="auto-close-${id}" value="${door.CloseSpeed}" min="10" max="100" style="padding:6px;" />
                    </div>
                </div>
                <div style="margin-bottom:8px;">
                    <label style="font-size:0.7rem; color:var(--neon-blue);">Açık Kalma (Sn)</label>
                    <input type="number" id="auto-wait-${id}" value="${door.WaitTime}" min="0" max="30" style="padding:6px;" />
                </div>
                
                <label style="font-size:0.7rem; color:var(--neon-blue);">GEÇİŞ SENSÖRLERİ:</label>
                <div class="sensor-grid">
                    <label class="checkbox-item"><input type="checkbox" id="sens-entry-free-${id}" ${door.Access.EntryFree ? 'checked' : ''} /> Serbest Giriş</label>
                    <label class="checkbox-item"><input type="checkbox" id="sens-entry-auth-${id}" ${door.Access.EntryAuth ? 'checked' : ''} /> Yetkili Giriş</label>
                    <label class="checkbox-item"><input type="checkbox" id="sens-exit-free-${id}" ${door.Access.ExitFree ? 'checked' : ''} /> Serbest Çıkış</label>
                    <label class="checkbox-item"><input type="checkbox" id="sens-exit-auth-${id}" ${door.Access.ExitAuth ? 'checked' : ''} /> Yetkili Çıkış</label>
                </div>`;
                break;

            case 2: // MANUEL MOD
                html += `
                <strong style="display:block; text-align:center; margin-bottom:5px; color:var(--neon-orange);">MANUEL KONTROL</strong>
                <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:8px;">
                    <button class="btn-primary" onclick="controlDoor(${id}, 'OPEN')" style="font-size:0.85rem;"><i class="fas fa-door-open"></i> AÇ</button>
                    <button class="btn-primary" onclick="controlDoor(${id}, 'CLOSE')" style="font-size:0.85rem; border-color:var(--neon-red); color:var(--neon-red);"><i class="fas fa-door-closed"></i> KAPAT</button>
                </div>`;
                break;

            case 3: // SERBEST MOD
                html += `<div style="text-align:center; padding:10px;"><i class="fas fa-hand-paper" style="font-size:2rem; color:var(--neon-green); margin-bottom:10px;"></i><p style="margin:0; color:var(--neon-green);">SERBEST MOD</p><p style="font-size:0.8rem; color:#ccc;">Ayar yok. Kapı serbest.</p></div>`;
                break;

            case 4: // PASİF MOD
                html += `
                <strong style="display:block; text-align:center; margin-bottom:5px; color:var(--neon-red);">PASİF DURUMU</strong>
                <label style="font-size:0.7rem; color:var(--neon-blue);">Kapı Konumu:</label>
                <select id="passive-select-${id}" style="margin-bottom:0; padding:6px;">
                    <option value="OPEN" ${door.PassiveState === 'OPEN' ? 'selected' : ''}>SÜREKLİ AÇIK</option>
                    <option value="CLOSED" ${door.PassiveState === 'CLOSED' ? 'selected' : ''}>SÜREKLİ KAPALI</option>
                </select>`;
                break;

            case 5: // TEST MODU
                html += `
                <strong style="display:block; text-align:center; margin-bottom:5px; color:var(--neon-purple);">TEST PARAMETRELERİ</strong>
                <div style="display:flex; gap:6px;">
                    <div style="flex:1">
                        <label style="font-size:0.7rem; color:var(--neon-blue);">Açık (Sn)</label>
                        <input type="number" id="test-open-${id}" value="${door.TestCycle ? door.TestCycle.OpenTime : 5}" style="padding:6px;" />
                    </div>
                    <div style="flex:1">
                        <label style="font-size:0.7rem; color:var(--neon-blue);">Kapalı (Sn)</label>
                        <input type="number" id="test-close-${id}" value="${door.TestCycle ? door.TestCycle.CloseTime : 5}" style="padding:6px;" />
                    </div>
                </div>`;
                break;
        }

        if(mode !== 2 && mode !== 3){
            html += `<button class="btn-success" style="width:100%; margin-top:10px; font-size:0.85rem;" onclick="applySettings(${id})"><i class="fas fa-save"></i> AYARLARI KAYDET</button></div>`;
        } else {
            html += `</div>`;
        }
        
        return html;
    }
        
    function updateMgmtTargetSelect(){
        const type = document.getElementById('mgmt-target-type').value;
        const targetSelect = document.getElementById('mgmt-target-id');
        
        targetSelect.innerHTML = '';

        const reportArea = document.getElementById('report-buttons-area');
        const groupDashboard = document.getElementById('group-action-dashboard');

        if(type === 'door'){
            globalDoorsData.forEach(d => { 
                let opt = document.createElement('option'); 
                opt.value = d.DoorID; 
                opt.innerText = d.DoorName; 
                targetSelect.appendChild(opt); 
            });
            
            if(reportArea) reportArea.style.display = 'block';
            if(groupDashboard) groupDashboard.style.display = 'none';

        } else if(type === 'group'){
            const groups = [...new Set(globalDoorsData.map(d => d.GroupName))];
            
            groups.forEach(g => { 
                let opt = document.createElement('option'); 
                opt.value = g; 
                opt.innerText = g; 
                targetSelect.appendChild(opt); 
            });
            
            if(reportArea) reportArea.style.display = 'block';
            
            renderGroupDashboard();

        } else {
            targetSelect.innerHTML = '<option value="all">Tümü</option>';
            
            if(reportArea) reportArea.style.display = 'none';
            if(groupDashboard) groupDashboard.style.display = 'none';
        }
    }
    

    function updateAllDoorStatuses(){
        const filterType = document.getElementById('mgmt-target-type').value;
        const filterValue = document.getElementById('mgmt-target-id').value;
        const list = document.getElementById('door-list');
        list.innerHTML = '';

        // grup dashboard kontrolü
        if(filterType === 'group'){ 
            currentSelectedGroup = filterValue; 
            renderGroupDashboard(); 
        } else { 
            const gad = document.getElementById('group-action-dashboard'); 
            if(gad) gad.style.display = 'none'; 
            currentSelectedGroup = null; 
        }

        globalDoorsData.forEach(d => {
            let show=false;
            if(filterType === 'all') show=true;
            else if(filterType === 'group' && d.GroupName === filterValue) show=true;
            else if(filterType === 'door' && d.DoorID.toString() === filterValue) show=true;
            if(!show) return;

            let modeClass='', iconClass='';
            switch(d.Mode){
                case 1: modeClass='mode-auto'; iconClass='fa-robot'; break;
                case 2: modeClass='mode-manual'; iconClass='fa-hand-paper'; break;
                case 3: modeClass='mode-free'; iconClass='fa-door-open'; break;
                case 4: modeClass='mode-passive'; iconClass='fa-power-off'; break;
                case 5: modeClass='mode-test'; iconClass='fa-tools'; break;
            }

            const card = document.createElement('div'); 
            card.className = `door-card ${modeClass}`;
            if(!d.Online) card.style.opacity = '0.6';

            let html = `
                <div class="door-header">
                    <div><span class="door-name">${d.DoorName}</span><span class="door-sub" style="display:block;font-size:0.8rem;color:var(--text-muted)">ID: ${d.DoorID} | ${d.GroupName}</span></div>
                    <i class="fas ${iconClass}" style="font-size:1.4rem; color:rgba(255,255,255,0.5);"></i>
                </div>
                <div class="status-icon-container"><i class="fas ${iconClass}"></i></div>
                <div class="status-text-big">${DOOR_MODES[d.Mode]}</div>
                ${!d.Online ? '<div style="text-align:center; color:var(--neon-red);">(OFFLINE)</div>' : '' }
            `;

            if(currentRoleID >= 2 && d.Online){
                html += getSettingsPanelHTML(d);
                html += `<div style="margin-top:10px; border-top:1px solid rgba(255,255,255,0.06); padding-top:8px;">
                            <label style="font-size:0.8rem; color:#aaa;">MODU DEĞİŞTİR:</label>
                            <select onchange="changeDoorMode(${d.DoorID}, this.value)" style="width:100%; padding:8px; margin-top:6px;">
                                ${Object.entries(DOOR_MODES).map(([k,v])=>`<option value="${k}" ${k==d.Mode?'selected':''}>${v}</option>`).join('')}
                            </select>
                         </div>`;
            }
            card.innerHTML = html;
            list.appendChild(card);
        });
    }

async function changeDoorMode(id, val) {
    const newMode = parseInt(val);
    const token = sessionStorage.getItem('token');

    if(!token) {
        alert("Oturum süresi dolmuş. Lütfen tekrar giriş yapın.");
        return switchPanel('login');
    }

    // ÖNCE OPTIMISTIC UPDATE (hemen göster)
    const oldDoors = [...globalDoorsData];
    const doorIndex = globalDoorsData.findIndex(d => d.DoorID === id);
    if (doorIndex !== -1) {
        globalDoorsData[doorIndex] = {
            ...globalDoorsData[doorIndex],
            Mode: newMode,
            updating: true // Loading göstergesi için
        };
        
        // HEMEN RENDER ET
        if (typeof updateAllDoorStatuses === 'function') {
            updateAllDoorStatuses();
        }
    }

    try {
        const res = await fetch(`${API_BASE_URL}/api/doors/${id}/settings`, {
            method: 'PUT',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token 
            },
            body: JSON.stringify({ 
                Mode: newMode,
                // Diğer değerleri koru
                Speed: globalDoorsData.find(d => d.DoorID === id)?.OpenSpeed || 50,
                WaitTime: globalDoorsData.find(d => d.DoorID === id)?.WaitTime || 5
            })
        });

        const data = await res.json();

        if(data.status === 'success'){
            console.log('✅ Mod değişikliği başarılı:', data);
            
            // VERİTABANINDAN TAZE VERİ ÇEK
            await fetchDoorsData();
            
            // BAŞARI MESAJI
            const modeName = DOOR_MODES[newMode] || 'Bilinmeyen Mod';
            alert(`✅ Kapı modu "${modeName}" olarak güncellendi!`);
        } else {
            // HATA DURUMUNDA ESKİ VERİYE DÖN
            globalDoorsData = oldDoors;
            if (typeof updateAllDoorStatuses === 'function') {
                updateAllDoorStatuses();
            }
            alert('❌ Mod değiştirme başarısız: ' + (data.message || 'Bilinmeyen hata'));
        }

    } catch(err) {
        console.error("❌ Mod Değiştirme Hatası:", err);
        // HATA DURUMUNDA ESKİ VERİYE DÖN
        globalDoorsData = oldDoors;
        if (typeof updateAllDoorStatuses === 'function') {
            updateAllDoorStatuses();
        }
        alert('❌ Sunucu hatası. Lütfen tekrar deneyin.');
    } finally {
        // Loading göstergesini kaldır
        if (doorIndex !== -1) {
            globalDoorsData[doorIndex].updating = false;
        }
    }
}
async function applySettings(doorId) {
        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası.");

        // HTML'den değerleri oku
        const speedOpenInput = document.getElementById(`auto-open-${doorId}`);
        const speedCloseInput = document.getElementById(`auto-close-${doorId}`);
        const waitTimeInput = document.getElementById(`auto-wait-${doorId}`);

        // Eğer inputlar yoksa işlem yapma
        if(!speedOpenInput || !speedCloseInput || !waitTimeInput) return;

        const payload = {
            Mode: 1, 
            SpeedOpen: speedOpenInput.value,   
            SpeedClose: speedCloseInput.value, 
            WaitTime: waitTimeInput.value,
            Access: {
                 EntryFree: document.getElementById(`sens-entry-free-${doorId}`)?.checked || false,
                 EntryAuth: document.getElementById(`sens-entry-auth-${doorId}`)?.checked || false,
                 ExitFree: document.getElementById(`sens-exit-free-${doorId}`)?.checked || false,
                 ExitAuth: document.getElementById(`sens-exit-auth-${doorId}`)?.checked || false
            }
        };

        try {
            const res = await fetch(`${API_BASE_URL}/api/doors/${doorId}/settings`, {
                method: 'PUT',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token 
                },
                body: JSON.stringify(payload)
            });

            const data = await res.json();
            if(data.status === 'success'){
                alert("Ayarlar kaydedildi.");
                fetchDoorsData(); 
            } else {
                alert("Hata: " + data.message);
            }
        } catch(err){
            console.error(err);
            alert("Sunucu hatası.");
        }
    }
    // Scheduler UI dynamics
    function updateSchedulerSettingsUI(){
        const mode = parseInt(document.getElementById('sched-mode').value);
        const container = document.getElementById('sched-dynamic-settings');
        let html = '';
        switch(mode){
            case 1:
                html = `<div class="settings-panel"><strong style="color:var(--neon-blue)">OTOMATİK AYARLAR</strong>
                <div style="display:flex; gap:8px; margin-top:8px;">
                    <input type="number" id="sched-auto-open" placeholder="Açma Hızı" value="50" />
                    <input type="number" id="sched-auto-close" placeholder="Kapama Hızı" value="50" />
                    <input type="number" id="sched-auto-wait" placeholder="Bekleme (sn)" value="5" />
                </div>
                <div class="sensor-grid" style="margin-top:8px;">
                    <label class="checkbox-item"><input type="checkbox" id="sched-sens-1" checked /> Serbest Gir</label>
                    <label class="checkbox-item"><input type="checkbox" id="sched-sens-2" checked /> Yetkili Gir</label>
                    <label class="checkbox-item"><input type="checkbox" id="sched-sens-3" checked /> Serbest Çık</label>
                    <label class="checkbox-item"><input type="checkbox" id="sched-sens-4" checked /> Yetkili Çık</label>
                </div></div>`;
                break;
            case 4:
                html = `<div class="settings-panel"><strong style="color:var(--neon-red)">PASİF DURUMU</strong><select id="sched-passive-state" style="margin-top:6px; padding:8px;"><option value="CLOSED">SÜREKLİ KAPALI</option><option value="OPEN">SÜREKLİ AÇIK</option></select></div>`;
                break;
            case 5:
                html = `<div class="settings-panel"><strong style="color:var(--neon-purple)">TEST DÖNGÜSÜ</strong><div style="display:flex; gap:8px; margin-top:8px;"><input type="number" id="sched-test-open" placeholder="Açık Süre (sn)" value="5" /><input type="number" id="sched-test-close" placeholder="Kapalı Süre (sn)" value="5" /></div></div>`;
                break;
            default:
                html = `<div style="padding:10px; color:#aaa; font-size:0.9rem;">Bu mod için ek ayar gerekmez.</div>`;
        }
        container.innerHTML = html;
    }

    function updateTargetSelect(){
        const type = document.getElementById('sched-target-type').value;
        const targetSelect = document.getElementById('sched-target-id');
        
        targetSelect.innerHTML = '';

        if(type === 'door'){
            globalDoorsData.forEach(door => { 
                const opt = document.createElement('option'); 
                opt.value = door.DoorID; 
                opt.innerText = door.DoorName; 
                targetSelect.appendChild(opt); 
            });
        } else {
            const groups = [...new Set(globalDoorsData.map(d => d.GroupName))];
            groups.forEach(g => { 
                const opt = document.createElement('option'); 
                opt.value = g; 
                opt.innerText = g; 
                targetSelect.appendChild(opt); 
            });
        }
    }

    function toggleRecurrenceUI(){
        const recurType = document.getElementById('sched-recur-type').value;
        const stdDates = document.getElementById('sched-standard-dates');
        const recurOpts = document.getElementById('sched-recurrence-options');
        const daySelect = document.getElementById('sched-recur-day-week');
        
        if(recurType === 'none'){ 
            stdDates.style.display='flex'; 
            recurOpts.style.display='none'; 
        } else { 
            stdDates.style.display='none'; 
            recurOpts.style.display='flex'; 
            if(recurType==='weekly'){ 
                daySelect.style.display='block'; 
            } else { 
                daySelect.style.display='none'; 
            } 
        }
    }

    async function addSchedule() {
    const type = document.getElementById('sched-target-type').value;
    const target = document.getElementById('sched-target-id').value;
    const mode = parseInt(document.getElementById('sched-mode').value);
    const recurType = document.getElementById('sched-recur-type').value;

    let payload = {
        targetType: type,
        targetId: target,
        mode: mode,
        recurrenceType: recurType,
        settings: {} // Ayarları doldurmak için boş obje
    };

    // ============================================================
    // YENİ EKLENEN KISIM: Arayüzden Hız ve Süre Verilerini Okuma
    // ============================================================
    
    // Eğer Otomatik Mod (1) seçiliyse inputları oku
    if (mode === 1) {
        const elOpen = document.getElementById('sched-auto-open');
        const elClose = document.getElementById('sched-auto-close');
        const elWait = document.getElementById('sched-auto-wait');

        // Inputlar varsa ve değer girilmişse payload'a ekle
        if (elOpen && elOpen.value) payload.settings.SpeedOpen = parseInt(elOpen.value);
        if (elClose && elClose.value) payload.settings.SpeedClose = parseInt(elClose.value);
        if (elWait && elWait.value) payload.settings.WaitTime = parseInt(elWait.value);
    }
    // Eğer Test Modu (5) seçiliyse (UI'da varsa)
    else if (mode === 5) {
        // Test modu için özel inputlarınız varsa buraya ekleyebilirsiniz.
        // Şimdilik boş bırakıldı.
    }
    // ============================================================

    let timeString = "";

    if (recurType === 'none') {
        const startVal = document.getElementById('sched-start').value;
        const endVal = document.getElementById('sched-end').value;

        if (!startVal || !endVal) return alert("Lütfen başlangıç ve bitiş tarihlerini seçiniz.");

        payload.startTime = startVal;
        payload.endTime = endVal;

        timeString = `${startVal.replace('T', ' ')} → ${endVal.replace('T', ' ')}`;
    } else {
        const tStart = document.getElementById('sched-time-start').value;
        const tEnd = document.getElementById('sched-time-end').value;

        if (!tStart || !tEnd) return alert("Lütfen saat aralığını giriniz.");

        payload.startTime = tStart;
        payload.endTime = tEnd;

        let dayStr = "";
        if (recurType === 'weekly') {
            const daySel = document.getElementById('sched-recur-day-week');
            payload.recurrenceValue = daySel.value;
            dayStr = "Her " + daySel.options[daySel.selectedIndex].text;
        }
        timeString = `${dayStr} | ${tStart} - ${tEnd}`;
    }

    const token = sessionStorage.getItem('token');
    if (!token) return alert("Oturum hatası. Lütfen giriş yapın.");

    try {
        const res = await fetch(`${API_BASE_URL}/api/scheduler/add`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token
            },
            body: JSON.stringify(payload)
        });

        const data = await res.json();

        if (data.status === 'success') {
            const newScheduleId = data.id || 0;

            const list = document.getElementById('schedule-list');
            const cardId = `sched-card-${type}-${String(target).replace(/\s+/g, '-')}`;
            let card = document.getElementById(cardId);

            // UI'da gösterilecek ekstra bilgi (Hız ayarı var mı?)
            let extraInfo = "";
            if(mode === 1 && payload.settings.SpeedOpen) {
                extraInfo = ` <span style="font-size:0.75rem; color:var(--neon-green);">(Özel Ayarlı)</span>`;
            }

            const itemHTML = `
                <div id="sched-item-${newScheduleId}" style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid rgba(255,255,255,0.06); padding:8px 0; margin-top:5px;">
                    <div>
                        <span style="color:#ddd; font-size:0.9rem; display:block;">
                            <i class="far fa-clock" style="color:var(--neon-blue)"></i> ${timeString}
                        </span>
                        <div style="font-size:0.8rem; color:#aaa; margin-top:4px;">
                            ${DOOR_MODES[mode]} ${extraInfo}
                        </div>
                    </div>
                    <button class="btn-danger" style="padding:4px 8px;" onclick="deleteSchedule(${newScheduleId})">X</button>
                </div>`;

            if (!card) {
                card = document.createElement('div');
                card.id = cardId;
                card.className = 'door-card mode-auto';
                card.innerHTML = `<h3 style="font-size:1rem; margin:0 0 8px 0;">${type.toUpperCase()}: <span style="color:white">${target}</span></h3><div class="schedule-entries">${itemHTML}</div>`;
                list.appendChild(card);
            } else {
                card.querySelector('.schedule-entries').insertAdjacentHTML('beforeend', itemHTML);
            }

            alert("Zamanlama Başarıyla Kaydedildi!");
        } else {
            alert(data.message || 'Zamanlama eklenemedi.');
        }

    } catch (err) {
        console.error("Scheduler Hatası:", err);
        alert("Sunucu hatası.");
    }
}

    async function deleteSchedule(id){
        if(!confirm("Bu zamanlamayı silmek istediğinize emin misiniz?")) return;

        const token = sessionStorage.getItem('token');
        try {
            const res = await fetch(`${API_BASE_URL}/api/scheduler/delete/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': 'Bearer ' + token }
            });
            const data = await res.json();
            
            if(data.status === 'success'){
                const el = document.getElementById(`sched-item-${id}`);
                if(el) el.remove();
                alert("Silindi.");
            } else {
                alert("Silinemedi: " + data.message);
            }
        } catch(err) { console.error(err); alert("Hata."); }
    }

    function renderGroupDashboard(){
        const dashboard = document.getElementById('group-action-dashboard');
        const groupName = document.getElementById('mgmt-target-id')?.value || null;
        if(!groupName || groupName === 'all'){ if(dashboard) dashboard.style.display='none'; return; }
        if(dashboard) dashboard.style.display='block';
        document.getElementById('selected-group-title').innerText = groupName;
        const membersList = document.getElementById('group-members-container');
        membersList.innerHTML = '';
        const doorsInGroup = globalDoorsData.filter(d => d.GroupName === groupName);
        doorsInGroup.forEach(d=>{
            let statusColor = d.Online ? 'var(--neon-green)' : 'var(--neon-red)';
            let item = document.createElement('div'); item.className='mini-door-item';
            item.innerHTML = `<span style="display:flex; align-items:center; gap:10px;"><i class="fas fa-circle" style="font-size:0.6rem; color:${statusColor}"></i> ${d.DoorName}</span><span style="color:var(--text-muted); font-size:0.8rem;">${DOOR_MODES[d.Mode]}</span>`;
            membersList.appendChild(item);
        });
        updateGroupBulkSettingsUI();
    }

    function updateGroupBulkSettingsUI(){
        const mode = parseInt(document.getElementById('grp-bulk-mode-select').value);
        const container = document.getElementById('grp-bulk-dynamic-settings');
        let html = '';
        switch(mode){
            case 1:
                html = `<div class="settings-panel" style="margin-top:0;"><div style="display:flex; gap:8px; margin-bottom:8px;"><div style="flex:1"><label style="font-size:0.8rem;color:var(--neon-blue)">Açma Hızı</label><input id="grp-auto-open" type="number" value="60" style="padding:8px;" /></div><div style="flex:1"><label style="font-size:0.8rem;color:var(--neon-blue)">Kapama Hızı</label><input id="grp-auto-close" type="number" value="40" style="padding:8px;" /></div></div><div style="margin-bottom:8px;"><label style="font-size:0.8rem;color:var(--neon-blue)">Açık Kalma (Sn)</label><input id="grp-auto-wait" type="number" value="5" style="padding:8px;" /></div><label style="font-size:0.8rem;color:var(--neon-blue)">SENSÖRLER:</label><div class="sensor-grid"><label class="checkbox-item"><input id="grp-sens-1" type="checkbox" checked /> Serbest Gir</label><label class="checkbox-item"><input id="grp-sens-2" type="checkbox" checked /> Yetkili Gir</label><label class="checkbox-item"><input id="grp-sens-3" type="checkbox" checked /> Serbest Çık</label><label class="checkbox-item"><input id="grp-sens-4" type="checkbox" checked /> Yetkili Çık</label></div></div>`;
                break;
            case 2:
                html = `<div style="text-align:center; padding:18px; color:#aaa;"><i class="fas fa-hand-paper" style="font-size:2rem;"></i><br>Kapılar manuel kontrole alınacak.</div>`;
                break;
            case 3:
                html = `<div style="text-align:center; padding:18px; color:var(--neon-green);"><i class="fas fa-door-open" style="font-size:2rem;"></i><br>Kapılar serbest bırakılacak.</div>`;
                break;
            case 4:
                html = `<div class="settings-panel"><label style="font-size:0.8rem; color:var(--neon-red)">PASİF KONUMU:</label><select id="grp-passive-state" style="margin-top:6px; padding:8px;"><option value="CLOSED">SÜREKLİ KAPALI</option><option value="OPEN">SÜREKLİ AÇIK</option></select></div>`;
                break;
            case 5:
                html = `<div class="settings-panel"><div style="display:flex; gap:8px;"><div style="flex:1"><label style="font-size:0.8rem;color:var(--neon-purple)">Açık Süre (sn)</label><input id="grp-test-open" type="number" value="5" style="padding:8px;" /></div><div style="flex:1"><label style="font-size:0.8rem;color:var(--neon-purple)">Kapalı Süre (sn)</label><input id="grp-test-close" type="number" value="5" style="padding:8px;" /></div></div></div>`;
                break;
        }
        container.innerHTML = html;
    }

    async function applyGroupBulkActionWithSettings(){
        const groupName = currentSelectedGroup;
        if(!groupName) return alert('Lütfen işlem yapılacak grubu seçin.');
        
        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası. Lütfen giriş yapın.");

        const mode = parseInt(document.getElementById('grp-bulk-mode-select').value);

        if(!confirm(`"${groupName}" grubundaki TÜM kapılar güncellenecek.\nBu işlem geri alınamaz. Onaylıyor musunuz?`)) return;

        let settingsPayload = {};

        switch(mode){
            case 1: // OTOMATİK MOD
                settingsPayload = {
                    // DÜZELTME BURADA YAPILDI:
                    // Backend 'SpeedOpen' bekliyor, eskiden 'OpenSpeed' yazıyordu.
                    SpeedOpen: document.getElementById('grp-auto-open').value, 
                    
                    // Backend 'SpeedClose' bekliyor, eskiden 'CloseSpeed' yazıyordu.
                    SpeedClose: document.getElementById('grp-auto-close').value, 
                    
                    WaitTime: document.getElementById('grp-auto-wait').value,
                    Access: {
                        EntryFree: document.getElementById('grp-sens-1').checked,
                        EntryAuth: document.getElementById('grp-sens-2').checked,
                        ExitFree: document.getElementById('grp-sens-3').checked,
                        ExitAuth: document.getElementById('grp-sens-4').checked
                    }
                };
                break;
            case 4: 
                settingsPayload = {
                    PassiveState: document.getElementById('grp-passive-state').value
                };
                break;
            case 5: 
                settingsPayload = {
                    TestCycle: {
                        OpenTime: document.getElementById('grp-test-open').value,
                        CloseTime: document.getElementById('grp-test-close').value
                    }
                };
                break;
        }

        try {
            const res = await fetch(`${API_BASE_URL}/api/groups/apply-settings`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({
                    groupName: groupName,
                    targetMode: mode,
                    settings: settingsPayload
                })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert(`İşlem Başarılı!\n"${groupName}" grubundaki kapılar güncellendi.`);
                fetchDoorsData(); 
            } else {
                alert(data.message || 'Toplu güncelleme sırasında bir hata oluştu.');
            }

        } catch(err){
            console.error("Bulk Action Hatası:", err);
            alert("Sunucuya ulaşılamadı. Ayarlar kaydedilemedi.");
        }
    }

    function renderGroupManagementUI(){
        const groupSelect = document.getElementById('group-select-action');
        const existingGroups = [...new Set(globalDoorsData.map(d=>d.GroupName))].filter(g=>g!=='Genel');
        
        while(groupSelect.options.length>1) groupSelect.remove(1);
        
        existingGroups.forEach(g=>{ const opt=document.createElement('option'); opt.value=g; opt.innerText=`GRUP: ${g}`; groupSelect.appendChild(opt); });
        
        const selectionContainer = document.getElementById('group-selection-list');
        selectionContainer.innerHTML = '';
        
        globalDoorsData.forEach(door=>{
            const item = document.createElement('label'); item.className='checkbox-item'; item.style.justifyContent='space-between';
            const currentGroupBadge = `<span style="font-size:0.7rem; color:var(--text-muted); border:1px solid #555; padding:2px 6px; border-radius:4px;">${door.GroupName}</span>`;
            item.innerHTML = `<span>${door.DoorName} (ID: ${door.DoorID})</span><div style="display:flex; align-items:center; gap:10px;">${currentGroupBadge}<input type="checkbox" class="door-group-checkbox" value="${door.DoorID}" style="width:18px; height:18px;" /></div>`;
            selectionContainer.appendChild(item);
        });
        
        renderExistingGroups(); 
        toggleGroupInput();
    }

    function toggleGroupInput(){
        const val = document.getElementById('group-select-action').value;
        const inputContainer = document.getElementById('new-group-input-container');
        if(val === 'new'){ inputContainer.style.display='block'; } else { inputContainer.style.display='none'; }
    }

    function renderExistingGroups(){
        const container = document.getElementById('existing-groups-list'); container.innerHTML = '';
        const groups = [...new Set(globalDoorsData.map(d=>d.GroupName))];
        groups.forEach(groupName=>{
            const doorsInGroup = globalDoorsData.filter(d=>d.GroupName===groupName);
            const card = document.createElement('div'); card.className='door-card'; card.style.width='100%'; card.style.borderColor='var(--neon-purple)';
            let doorsListHTML = '';
            if(groupName !== 'Genel') doorsListHTML = doorsInGroup.map(d=>`<li style="color:#ddd; font-size:0.85rem; display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">${d.DoorName}<i class="fas fa-times-circle" style="color:var(--neon-red); cursor:pointer;" onclick="removeDoorFromGroup(${d.DoorID})" title="Gruptan Çıkar"></i></li>`).join('');
            else doorsListHTML = doorsInGroup.map(d=>`<li style="color:#ddd; font-size:0.85rem;">${d.DoorName}</li>`).join('');
            const dissolveButton = groupName !== 'Genel' ? `<div class="card-actions" style="margin-top:10px;"><button class="btn-card-action" onclick="dissolveGroup('${groupName}')" style="border-color:var(--neon-red); color:var(--neon-red);"><i class="fas fa-trash"></i> GRUBU BOZ</button></div>` : '';
            card.innerHTML = `<div class="door-header"><span class="door-name" style="font-size:1.05rem;">${groupName}</span><span style="font-size:0.85rem; color:var(--neon-blue);">${doorsInGroup.length} Kapı</span></div><ul style="padding-left:18px; margin:10px 0;">${doorsListHTML}</ul>${dissolveButton}`;
            container.appendChild(card);
        });
    }

    async function saveGroupChanges(){
        const action = document.getElementById('group-select-action').value;
        let groupName = "";

        if(action === 'new'){ 
            groupName = document.getElementById('new-group-name').value.trim(); 
            if(!groupName) return alert("Lütfen geçerli bir grup adı giriniz!"); 
        } else {
            groupName = action;
        }

        const checkboxes = document.querySelectorAll('.door-group-checkbox:checked');
        if(checkboxes.length === 0) return alert("Lütfen gruba eklenecek en az bir kapı seçiniz!");

        const selectedIds = Array.from(checkboxes).map(cb => parseInt(cb.value));

        const conflicts = [];
        selectedIds.forEach(id => { 
            const door = globalDoorsData.find(d => d.DoorID === id); 
            if(door && door.GroupName && door.GroupName !== 'Genel' && door.GroupName !== groupName) {
                conflicts.push(`${door.DoorName} (Mevcut Grup: ${door.GroupName})`);
            }
        });

        if(conflicts.length > 0) {
            return alert(`DİKKAT! Seçilen bazı kapılar zaten başka gruplara ait:\n\n- ${conflicts.join('\n- ')}\n\nLütfen önce bu kapıları eski gruplarından çıkarın.`);
        }

        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası.");

        try {
            const res = await fetch(`${API_BASE_URL}/api/groups/save`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token 
                },
                body: JSON.stringify({
                    groupName: groupName,
                    doorIds: selectedIds
                })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert(`İşlem Başarılı! "${groupName}" grubu güncellendi.`);

                if(action === 'new') {
                    document.getElementById('new-group-name').value = '';
                    document.getElementById('group-select-action').value = 'new';
                }
                
                toggleGroupInput();

                fetchDoorsData().then(() => {
                    renderGroupManagementUI();
                });

            } else {
                alert(data.message || 'Grup kaydetme başarısız.');
            }

        } catch(err){
            console.error("Grup Kayıt Hatası:", err);
            alert("Sunucu hatası.");
        }
    }

    async function removeDoorFromGroup(doorId){
        if(!confirm('Bu kapıyı gruptan çıkarmak istediğinize emin misiniz?\nKapı otomatik olarak "Genel" grubuna taşınacaktır.')) return;

        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası. Lütfen giriş yapın.");

        try {
            const res = await fetch(`${API_BASE_URL}/api/groups/remove-door`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ doorId: doorId })
            });

            const data = await res.json();

            if(data.status === 'success'){
                fetchDoorsData().then(() => {
                    renderGroupManagementUI();
                });
            } else {
                alert(data.message || 'Kapı gruptan çıkarılamadı.');
            }

        } catch(err){
            console.error("Grup Çıkarma Hatası:", err);
            alert("Sunucu hatası.");
        }
    }

    async function dissolveGroup(groupName){
        if(!confirm(`"${groupName}" grubunu kalıcı olarak silmek istiyor musunuz?\n\nBu gruptaki tüm kapılar otomatik olarak 'Genel' grubuna aktarılacaktır.`)) return;

        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası. Lütfen giriş yapın.");

        try {
            const res = await fetch(`${API_BASE_URL}/api/groups/delete`, {
                method: 'POST', 
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ groupName: groupName })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert(`"${groupName}" grubu başarıyla silindi ve kapılar 'Genel' grubuna taşındı.`);
                fetchDoorsData().then(() => {
                    renderGroupManagementUI();
                });
            } else {
                alert(data.message || 'Grup silme işlemi başarısız.');
            }

        } catch(err){
            console.error("Grup Silme Hatası:", err);
            alert("Sunucu hatası.");
        }
    }

    
    function renderMaintenancePanel(){
        const list = document.getElementById('maintenance-door-list'); 
        list.innerHTML = '';

        globalDoorsData.forEach(d => {
            const card = document.createElement('div'); 
            card.className = 'door-card'; 
            card.style.borderColor = 'var(--neon-orange)'; 
            card.style.width = '300px';

            let lastMaintDate = "Kayıt Yok";
            
            if(d.MaintenanceLogs && d.MaintenanceLogs.length > 0){ 
                const sorted = [...d.MaintenanceLogs].sort((a,b) => new Date(b.date) - new Date(a.date)); 
                
                const dateObj = new Date(sorted[0].date);
                lastMaintDate = dateObj.toLocaleDateString('tr-TR') + ' ' + dateObj.toLocaleTimeString('tr-TR', {hour: '2-digit', minute:'2-digit'});
            }

            const safeDoorName = d.DoorName.replace(/'/g, "\\'");

            let html = `
                <div class="door-header">
                    <div>
                        <span class="door-name">${d.DoorName}</span>
                        <span class="door-sub" style="display:block;font-size:0.85rem;color:var(--text-muted)">ID: ${d.DoorID} | ${d.GroupName}</span>
                    </div>
                    <i class="fas fa-tools" style="font-size:1.2rem; color:var(--neon-orange)"></i>
                </div>
                <div style="text-align:center; margin:14px 0;">
                    <span style="display:block; color:#aaa; font-size:0.9rem;">SON BAKIM TARİHİ</span>
                    <span style="font-size:1rem; color:white;">${lastMaintDate}</span>
                </div>
                <div class="card-actions">
                    <button class="btn-card-action" style="border-color:var(--neon-orange); color:var(--neon-orange);" onclick="viewLogs(${d.DoorID}, '${safeDoorName}')">
                        <i class="fas fa-file-medical"></i> KAYITLARI YÖNET
                    </button>
                </div>`;
                
            card.innerHTML = html; 
            list.appendChild(card);
        });
    }

    function viewLogs(doorId, doorName){
        const logModal = document.getElementById('log-modal'); 
        const logContent = document.getElementById('log-content'); 
        const door = globalDoorsData.find(d=>d.DoorID===doorId);
        
        if(!door) return alert('Kapı bulunamadı.');
        
        let html = `<div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--neon-blue); padding-bottom:8px; margin-bottom:12px;"><h3 style="margin:0;"><i class="fas fa-tools"></i> BAKIM KAYITLARI: <span style="color:var(--neon-blue)">${doorName}</span></h3><div style="display:flex; gap:8px;"><button class="btn-success" onclick="downloadMaintenancePDF(${doorId}, '${doorName.replace(/'/g,"\\'")}')"><i class="fas fa-file-pdf"></i> PDF</button><button class="btn-primary" onclick="downloadMaintenanceXML(${doorId}, '${doorName.replace(/'/g,"\\'")}')"><i class="fas fa-file-code"></i> XML</button></div></div>
            <div class="settings-panel" style="background:rgba(255,255,255,0.03); border:1px solid #444;"><strong style="color:var(--neon-green)">+ YENİ BAKIM KAYDI EKLE</strong>
            <div style="display:grid; grid-template-columns: 1fr 1fr 1fr auto; gap:8px; margin-top:10px; align-items:center;">
                <input type="text" id="maint-person" placeholder="Bakım Yapan Kişi" />
                <input type="datetime-local" id="maint-date" value="${getLocalISOString()}" />
                <select id="maint-type"><option>Rutin Kontrol</option><option>Arıza Onarım</option><option>Parça Değişimi</option></select>
                <button class="btn-primary" onclick="addMaintenanceRecord(${doorId})">EKLE</button>
            </div></div>
            <div style="margin-top:14px;"><h4 style="color:#aaa;">GEÇMİŞ KAYITLAR</h4>${renderMaintenanceList(door.MaintenanceLogs)}</div>`;
        logContent.innerHTML = html; logModal.style.display='flex';
    }

    function renderMaintenanceList(logs){
        if(!logs || logs.length===0) return '<div style="text-align:center; padding:20px; color:#666;">Henüz kayıt bulunmamaktadır.</div>';
        
        logs.sort((a,b)=> new Date(b.date)-new Date(a.date));
        
        let tableHTML = `<table style="width:100%; border-collapse:collapse; font-size:0.9rem;">
            <thead>
                <tr>
                    <th style="padding:8px; border-bottom:1px solid rgba(255,255,255,0.06); text-align:left;">Tarih</th>
                    <th style="padding:8px; border-bottom:1px solid rgba(255,255,255,0.06); text-align:left;">Tür</th>
                    <th style="padding:8px; border-bottom:1px solid rgba(255,255,255,0.06); text-align:left;">Personel</th>
                </tr>
            </thead>
            <tbody>`;
            
        logs.forEach(log=>{ 
            let color = log.type.includes('Arıza') ? 'var(--neon-red)' : 'var(--neon-green)';
            
            let dateObj = new Date(log.date);
            let dateStr = dateObj.toLocaleDateString('tr-TR') + ' ' + dateObj.toLocaleTimeString('tr-TR', {hour: '2-digit', minute:'2-digit'});

            tableHTML += `
            <tr>
                <td style="padding:8px;">${dateStr}</td>
                <td style="padding:8px;color:${color};font-weight:700;">${log.type}</td>
                <td style="padding:8px;">${log.person}</td>
            </tr>`; 
        });
        
        tableHTML += `</tbody></table>`; 
        return tableHTML;
    }

    async function addMaintenanceRecord(doorId){
        const person = document.getElementById('maint-person').value.trim();
        const date = document.getElementById('maint-date').value;
        const type = document.getElementById('maint-type').value;

        if(!person || !date) return alert('Lütfen tüm alanları doldurunuz.');

        const token = sessionStorage.getItem('token');
        if(!token) return alert("Oturum hatası. Lütfen giriş yapın.");

        try {
            const res = await fetch(`${API_BASE_URL}/api/maintenance/add`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({
                    doorId: doorId,
                    person: person,
                    date: date,
                    type: type
                })
            });

            const data = await res.json();

            if(data.status === 'success'){
                alert('Bakım kaydı başarıyla eklendi!');
                await fetchDoorsData(); 

                const updatedDoor = globalDoorsData.find(d => d.DoorID === doorId);
                if(updatedDoor){
                    viewLogs(doorId, updatedDoor.DoorName);
                    renderMaintenancePanel();
                }

            } else {
                alert(data.message || 'Kayıt eklenemedi.');
            }

        } catch(err){
            console.error("Bakım Kaydı Hatası:", err);
            alert("Sunucu hatası.");
        }
    }

    function downloadMaintenancePDF(doorId, doorName){
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF();
        
        const door = globalDoorsData.find(d=>d.DoorID===doorId);
        if(!door || !door.MaintenanceLogs || door.MaintenanceLogs.length===0) return alert('İndirilecek kayıt bulunamadı.');
        
        doc.setFontSize(16); 
        doc.text(trToEn(`KAPI BAKIM RAPORU: ${doorName}`), 14, 22);
        
        doc.setFontSize(10); 
        doc.text(`Rapor Tarihi: ${new Date().toLocaleDateString()}`, 14, 30);
        
        const tableData = door.MaintenanceLogs
            .sort((a,b)=> new Date(b.date)-new Date(a.date))
            .map(l => {
                let dateObj = new Date(l.date);
                let dateStr = dateObj.toLocaleDateString('tr-TR') + ' ' + dateObj.toLocaleTimeString('tr-TR', {hour: '2-digit', minute:'2-digit'});
                
                return [
                    dateStr, 
                    trToEn(l.type), 
                    trToEn(l.person)
                ];
            });

        doc.autoTable({ 
            head:[['Tarih','Islem Turu','Personel']], 
            body: tableData, 
            startY:40, 
            theme:'grid' 
        });
        
        doc.save(`bakim_${trToEn(doorName).replace(/\s+/g,'_')}.pdf`);
    }

    function downloadMaintenanceXML(doorId, doorName){
        const door = globalDoorsData.find(d=>d.DoorID===doorId);
        if(!door || !door.MaintenanceLogs || door.MaintenanceLogs.length===0) return alert('İndirilecek kayıt bulunamadı.');
        downloadXML(`bakim_${doorName.replace(/\s+/g,'_')}.xml`, 'MaintenanceLogs', door.MaintenanceLogs);
    }

    function downloadXML(filename, rootNode, dataArray){
        let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
        xml += `<${rootNode}>\n`;
        dataArray.forEach(item=>{
            xml += '  <entry>\n';
            for(const [key,value] of Object.entries(item)){
                let val = value;
                if(typeof value === 'object' && value !== null) val = JSON.stringify(value);
                xml += `    <${key}>${String(val).replace(/&/g,'&amp;').replace(/</g,'&lt;')}</${key}>\n`;
            }
            xml += '  </entry>\n';
        });
        xml += `</${rootNode}>`;
        const blob = new Blob([xml], { type:'application/xml' });
        const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href=url; a.download=filename; document.body.appendChild(a); a.click(); document.body.removeChild(a);
    }

    function downloadHistory(type) {
        const filterType = document.getElementById('mgmt-target-type').value;
        const filterValue = document.getElementById('mgmt-target-id').value;
        
        let targetName = "";
        let logsToExport = [];

        // 1. KAPI FİLTRESİ
        if (filterType === 'door') {
            const door = globalDoorsData.find(d => d.DoorID == filterValue);
            
            if (!door) return alert('Lütfen geçerli bir kapı seçin.');
            
            targetName = door.DoorName;
            logsToExport = door.ModeLogs || [];
        } 
        // 2. GRUP FİLTRESİ
        else if (filterType === 'group') {
            targetName = filterValue + " Grubu";
            
            globalDoorsData.forEach(d => {
                if (d.GroupName === filterValue && d.ModeLogs && d.ModeLogs.length > 0) {
                    d.ModeLogs.forEach(log => {
                        logsToExport.push({
                            ...log,
                            DoorName: d.DoorName 
                        });
                    });
                }
            });
        } 
        else {
            return alert('Geçmiş indirmek için Kapı veya Grup seçin.');
        }

        // KAYIT KONTROLÜ
        if (logsToExport.length === 0) {
            return alert('Bu seçim için geçmiş kaydı bulunamadı.');
        }

        // TARİHE GÖRE SIRALA (Yeniden eskiye)
        logsToExport.sort((a, b) => new Date(b.Date) - new Date(a.Date));

        const safeFileName = `gecmis_${trToEn(targetName).replace(/\s+/g, '_')}`;

        // XML İNDİRME
        if (type === 'xml') {
            downloadXML(`${safeFileName}.xml`, 'HistoryLogs', logsToExport);
        } 
        // PDF İNDİRME
        else {
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF();

            doc.setFont("helvetica", "bold");
            doc.setFontSize(16);
            doc.text(trToEn(`MOD GECMISI RAPORU: ${targetName}`), 14, 22);
            
            doc.setFont("helvetica", "normal");
            doc.setFontSize(10);
            doc.text(`Tarih: ${new Date().toLocaleDateString()}`, 14, 28);

            const headers = [['Tarih', 'Eski Mod', 'Yeni Mod', 'Kullanici']];
            
            if (filterType === 'group') {
                headers[0].unshift('Kapi Adi'); // Kapı Adı -> Kapi Adi
            }

            const tableData = logsToExport.map(log => {
                const dateStr = log.Date ? log.Date.replace('T', ' ').substring(0, 16) : '-';
                
                const oldModeStr = DOOR_MODES[log.OldMode] || 'Bilinmiyor';
                const newModeStr = DOOR_MODES[log.NewMode] || 'Bilinmiyor';

                let row = [
                    dateStr, 
                    trToEn(oldModeStr), 
                    trToEn(newModeStr), 
                    trToEn(log.User)
                ];

                if (filterType === 'group') {
                    row.unshift(trToEn(log.DoorName || '-'));
                }
                return row;
            });

            doc.autoTable({
                head: headers,
                body: tableData,
                startY: 36,
                theme: 'grid',
                styles: { fontSize: 9 },
                headStyles: { fillColor: [41, 128, 185] }
            });

            doc.save(`${safeFileName}.pdf`);
        }
    }

    function checkAdminButtonVisibility() {
        const adminPanel = document.getElementById('superadmin-controls');
        // Yeni eklediğimiz kart
        const adminCard = document.getElementById('admin-user-card');

        if (currentRoleID === 3) { // 3 = SuperAdmin
            if(adminPanel) adminPanel.style.display = 'block';
            if(adminCard) adminCard.style.display = 'block'; // Kartı aç
        } else {
            if(adminPanel) adminPanel.style.display = 'none';
            if(adminCard) adminCard.style.display = 'none'; // Kartı kapa
        }
    }

    function addNewDoorUI() {
        document.getElementById('new-door-name-input').value = '';
        document.getElementById('new-door-ip-input').value = '';
        
        document.getElementById('add-door-modal').style.display = 'flex';
    }

    function closeAddDoorModal() {
        document.getElementById('add-door-modal').style.display = 'none';
    }

    async function saveNewDoorFromModal() {
        const doorName = document.getElementById('new-door-name-input').value.trim();
        const ipAddress = document.getElementById('new-door-ip-input').value.trim();

        if (!doorName || !ipAddress) {
            return alert("Lütfen Kapı Adı ve IP Adresi alanlarını doldurunuz.");
        }

        const ipRegex = /^(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.(25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$/;
        if (!ipRegex.test(ipAddress)) {
            return alert("Geçersiz IP adresi formatı!");
        }

        const token = sessionStorage.getItem('token');
        if (!token) return alert("Oturum hatası. Lütfen tekrar giriş yapın.");

        try {
            const res = await fetch(`${API_BASE_URL}/api/doors/add`, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({ doorName, ipAddress })
            });

            const data = await res.json();

            if (data.status === 'success') {
                alert("✅ " + data.message);
                closeAddDoorModal(); 
                
                await fetchDoorsData(); 

                renderGroupManagementUI(); 
                
            } else {
                alert("❌ Hata: " + data.message);
            }
        } catch (err) {
            console.error(err);
            alert("Sunucu ile iletişim hatası.");
        }
    }

    // =========================================================
    // KULLANICI YÖNETİM FONKSİYONLARI (YENİ EKLENEN)
    // =========================================================

    async function fetchUsersData() {
        const token = sessionStorage.getItem('token');
        if (!token) return;

        try {
            const res = await fetch(`${API_BASE_URL}/api/users/list`, {
                headers: { 'Authorization': 'Bearer ' + token }
            });
            const data = await res.json();

            if (data.status === 'success') {
                renderUserTable(data.users);
            } else {
                alert(data.message);
                switchPanel('dashboard');
            }
        } catch (err) {
            console.error("Kullanıcı çekme hatası:", err);
        }
    }


    function renderUserTable(users) {
    const tbody = document.getElementById('users-table-body');
    tbody.innerHTML = '';

    // Rollerin ID karşılıkları
    const roles = [
        { id: 1, name: 'User' },
        { id: 2, name: 'Admin' },
        { id: 3, name: 'SuperAdmin' }
        // TechnicalStaff (ID:4) listeye koymuyoruz, çünkü manuel seçilemez.
    ];

    users.forEach(user => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.1)';
        
        // --- 1. TEKNİK PERSONEL KONTROLÜ (YENİ) ---
        // Eğer kullanıcı TechnicalStaff (4) ise Select kutusu kilitli olsun.
        const isTechnical = (user.rolesroleid === 4);
        const disabledAttr = isTechnical ? 'disabled' : '';
        const disabledStyle = isTechnical ? 'opacity:0.5; cursor:not-allowed;' : '';

        // Select Box oluşturma
        let roleOptions = '';
        if (isTechnical) {
            // Sadece tek bir kilitli seçenek ekle
            roleOptions = `<option value="4" selected>TechnicalStaff</option>`;
        } else {
            // Diğer rolleri listele
            roles.forEach(r => {
                const selected = (user.rolesroleid === r.id) ? 'selected' : '';
                roleOptions += `<option value="${r.id}" ${selected}>${r.name}</option>`;
            });
        }

        // --- 2. DURUM (AKTİF/PASİF) İKONU (YENİ) ---
        const statusIcon = user.status ? 'fa-check-circle' : 'fa-times-circle';
        const statusColor = user.status ? 'var(--neon-green)' : 'var(--neon-red)';
        const statusText = user.status ? 'Aktif' : 'Pasif';

        tr.innerHTML = `
            <td style="padding:10px;">#${user.userid}</td>
            <td style="padding:10px;">${user.userfirstname} ${user.usersurname}</td>
            <td style="padding:10px; color:var(--text-muted);">${user.email}</td>
            <td style="padding:10px;"><span style="color:var(--neon-blue)">${user.rolename || 'Tanımsız'}</span></td>
            
            <td style="padding:10px; text-align:center;">
                <button onclick="toggleUserStatus(${user.userid})" 
                        style="background:none; border:none; cursor:pointer; font-size:1.2rem; color:${statusColor};" 
                        title="${statusText} - Değiştirmek için tıkla">
                    <i class="fas ${statusIcon}"></i>
                </button>
            </td>

            <td style="padding:10px;">
                <select id="role-select-${user.userid}" style="padding:5px; margin:0; width:100%; ${disabledStyle}" ${disabledAttr}>
                    ${roleOptions}
                </select>
            </td>

            <td style="padding:10px; text-align:center;">
                <button class="btn-primary" 
                        style="padding:5px 10px; font-size:0.8rem; ${disabledStyle}" 
                        onclick="updateUserRole(${user.userid})" ${disabledAttr}>
                    <i class="fas fa-save"></i>
                </button>
            </td>
        `;
        tbody.appendChild(tr);
      });
    }

    async function updateUserRole(targetUserId) {
        const selectBox = document.getElementById(`role-select-${targetUserId}`);
        const newRoleId = parseInt(selectBox.value);

        if(!confirm(`Kullanıcı (ID: ${targetUserId}) yetkisi güncellenecek. Onaylıyor musunuz?`)) return;

        const token = sessionStorage.getItem('token');
        try {
            const res = await fetch(`${API_BASE_URL}/api/users/update-role`, {
                method: 'PUT',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token 
                },
                body: JSON.stringify({ targetUserId, newRoleId })
            });
            const data = await res.json();

            if (data.status === 'success') {
                alert('Yetki başarıyla güncellendi!');
                fetchUsersData(); // Tabloyu yenile
            } else {
                alert('Hata: ' + data.message);
            }
        } catch (err) {
            console.error(err);
            alert('Sunucu hatası.');
        }
    }


    async function toggleUserStatus(targetUserId) {
    if(!confirm('Bu kullanıcının Aktif/Pasif durumunu değiştirmek istediğinize emin misiniz?')) return;

    const token = sessionStorage.getItem('token');
    try {
        const res = await fetch(`${API_BASE_URL}/api/users/toggle-status`, {
            method: 'PUT',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token 
            },
            body: JSON.stringify({ targetUserId })
        });
        const data = await res.json();

        if (data.status === 'success') {
            // Tabloyu yenile ki ikonun rengi değişsin
            fetchUsersData(); 
        } else {
            alert('Hata: ' + data.message);
        }
    } catch (err) {
        console.error(err);
        alert('Sunucu hatası.');
    }
   }

    window.onload = async () => {
        const token = sessionStorage.getItem('token');
        
        if (token) {
            await fetchUserData(); 
            
            if (currentUserName) {
                switchPanel('dashboard');
                fetchDoorsData();
            } else {
                switchPanel('login');
            }
        } else {
            switchPanel('login');
        }

        const loader = document.getElementById('app-loader');
        if(loader) {
            loader.style.opacity = '0'; 
            setTimeout(() => { loader.style.display = 'none'; }, 300); 
        }
    };

// =========================================================
// KAPI YETKİLENDİRME (DB + TABLO GÖRÜNÜMÜ)
// =========================================================

let currentAssignmentUserId = null;

// 1. Kullanıcıları Veritabanından Çek ve Tabloya Yaz
async function fetchAssignableUsers() {
    const token = sessionStorage.getItem('token');
    const tbody = document.getElementById('assignments-table-body');
    if (!tbody) return;

    // Yükleniyor animasyonu
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:30px; color:#aaa;">Veriler Yükleniyor...</td></tr>';

    try {
        // API'den kullanıcıları çek (Server.js'de bu endpoint hazır olmalı)
        const res = await fetch(`${API_BASE_URL}/api/assignments/users`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();

        tbody.innerHTML = ''; // Tabloyu temizle

        if (data.status === 'success' && data.users.length > 0) {
            data.users.forEach(u => {
                const tr = document.createElement('tr');
                
                // Rol Rengi Ayarlama
                let roleStyle = 'color: white;';
                if(u.rolename === 'SuperAdmin') roleStyle = 'color: var(--neon-red); font-weight:bold;';
                else if(u.rolename === 'Admin') roleStyle = 'color: var(--neon-purple); font-weight:bold;';
                else if(u.rolename === 'TechnicalStaff') roleStyle = 'color: var(--neon-orange);';

                // E-posta alanı yoksa placeholder koy
                const email = u.email || 'Belirtilmemiş';

                tr.innerHTML = `
                    <td>#${u.userid}</td>
                    <td style="font-weight:600;">${u.userfirstname} ${u.usersurname}</td>
                    <td style="color:#aaa;">${email}</td>
                    <td style="${roleStyle}">${u.rolename}</td>
                    <td>
                        <span id="door-count-${u.userid}" style="background:rgba(255,255,255,0.1); padding:2px 8px; border-radius:4px;">...</span>
                    </td>
                    <td style="text-align:right;">
                        <button class="btn-action-cyan" onclick="openAssignmentModal(${u.userid}, '${u.userfirstname} ${u.usersurname}')">
                            YETKİ VER
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);

                // Kapı sayısını asenkron çek
                fetchUserDoorCount(u.userid);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding:20px;">Listelenecek kullanıcı bulunamadı.</td></tr>';
        }

    } catch (err) {
        console.error("Tablo Hatası:", err);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color:var(--neon-red);">Sunucu hatası! Veriler alınamadı.</td></tr>';
    }
}

// 2. Kullanıcının Yetkili Olduğu Kapı Sayısını Getir
async function fetchUserDoorCount(userId) {
    const token = sessionStorage.getItem('token');
    try {
        const res = await fetch(`${API_BASE_URL}/api/assignments/${userId}`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        const span = document.getElementById(`door-count-${userId}`);
        if (span && data.status === 'success') {
            const count = data.doorIds.length;
            span.innerText = count > 0 ? `${count} Kapı` : 'Yetki Yok';
            span.style.color = count > 0 ? 'var(--neon-green)' : '#aaa';
        }
    } catch (e) { console.error(e); }
}

// 3. Modalı Aç ve Checkboxları Doldur
async function openAssignmentModal(userId, userName) {
    currentAssignmentUserId = userId;
    document.getElementById('modal-user-name').innerText = userName;
    
    const modal = document.getElementById('assignment-modal');
    modal.style.display = 'flex';
    
    const container = document.getElementById('modal-door-list');
    container.innerHTML = '<div style="color:white; text-align:center; width:100%;">Kapı listesi yükleniyor...</div>';

    const token = sessionStorage.getItem('token');

    // 1. Tüm Kapıları Getir (Eğer boşsa çek)
    if (globalDoorsData.length === 0) await fetchDoorsData();

    // 2. Kullanıcının Mevcut Yetkilerini Getir
    let authorizedDoors = [];
    try {
        const res = await fetch(`${API_BASE_URL}/api/assignments/${userId}`, {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        const data = await res.json();
        if(data.status === 'success') authorizedDoors = data.doorIds;
    } catch(e) { console.error(e); }

    // 3. Listeyi Oluştur
    container.innerHTML = '';
    if(globalDoorsData.length === 0){
        container.innerHTML = '<p>Sistemde kapı yok.</p>';
        return;
    }

    globalDoorsData.forEach(door => {
        const isChecked = authorizedDoors.includes(door.DoorID) ? 'checked' : '';
        
        const div = document.createElement('div');
        div.className = 'modal-item-card';
        // HTML yapısı (Label tüm alanı kaplasın diye)
        div.innerHTML = `
            <input type="checkbox" id="chk-door-${door.DoorID}" class="modal-door-checkbox" value="${door.DoorID}" ${isChecked} style="width:18px; height:18px; accent-color:var(--neon-blue);">
            <label for="chk-door-${door.DoorID}" style="cursor:pointer; flex:1; display:flex; flex-direction:column;">
                <span style="font-weight:bold; color:white;">${door.DoorName}</span>
                <span style="font-size:0.75rem; color:#aaa;">${door.GroupName}</span>
            </label>
        `;
        container.appendChild(div);
    });
}

// 4. Modalı Kapat
function closeAssignmentModal() {
    document.getElementById('assignment-modal').style.display = 'none';
    currentAssignmentUserId = null;
}

// 5. Tümünü Seç / Kaldır
function toggleAllModalCheckboxes() {
    const checkboxes = document.querySelectorAll('.modal-door-checkbox');
    const allChecked = Array.from(checkboxes).every(cb => cb.checked);
    checkboxes.forEach(cb => { cb.checked = !allChecked; });
}

// 6. Kaydetme İşlemi
async function saveAssignmentsFromModal() {
    if (!currentAssignmentUserId) return;

    const checkboxes = document.querySelectorAll('.modal-door-checkbox:checked');
    const selectedIds = Array.from(checkboxes).map(cb => parseInt(cb.value));

    const token = sessionStorage.getItem('token');
    
    // Butonu geçici pasif yap
    const btn = document.querySelector('#assignment-modal .btn-primary');
    const orgText = btn.innerText;
    btn.innerText = 'KAYDEDİLİYOR...';
    btn.disabled = true;

    try {
        const res = await fetch(`${API_BASE_URL}/api/assignments/save`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + token
            },
            body: JSON.stringify({
                targetUserId: currentAssignmentUserId,
                selectedDoorIds: selectedIds
            })
        });

        const data = await res.json();
        if (data.status === 'success') {
            alert("✅ Yetkiler başarıyla güncellendi!");
            closeAssignmentModal();
            fetchAssignableUsers(); // Tabloyu güncelle (Sayılar değiştiği için)
        } else {
            alert("❌ Hata: " + data.message);
        }
    } catch (err) {
        console.error(err);
        alert("Sunucu hatası.");
    } finally {
        btn.innerText = orgText;
        btn.disabled = false;
    }
}

//----GOOGLE İLE GİRİŞ İÇİN --------
document.addEventListener("DOMContentLoaded", function () {

    // Google login butonu sayfada var mı?
    const googleBtn = document.getElementById("google-login-btn");
    if (!googleBtn) return; // login ekranı değilse çık

    // Google'ı başlat
    google.accounts.id.initialize({
        client_id: "45497727874-566k4a566l6ll4fb0jlmbpuuhu8b9p3b.apps.googleusercontent.com",
        callback: handleGoogleLogin
    });

    // Butonu çiz
    google.accounts.id.renderButton(googleBtn, {
        theme: "outline",
        size: "large",
        text: "continue_with",
        shape: "pill"
    });
});


//YENİ Google callback fonksiyonu
function handleGoogleLogin(response) {
    console.log("GOOGLE TOKEN:", response.credential);

    fetch("http://localhost:3000/api/auth/google", {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        credentials: "include",
        body: JSON.stringify({
            token: response.credential
        })
    })
    .then(res => res.json())
    .then(data => {
        if (data.status === "success") {

            // kritik satır 
            sessionStorage.setItem("token", data.token);

            //AKIŞI window.onload'a BIRAK
            location.reload();

        } else {
            alert("Google giriş başarısız");
        }
    })
    .catch(err => console.error(err));
}
