-- DDL-SetupDatabase.sql
-- BU SCRIPT SADECE İLK KURULUMDA BİR KEZ ÇALIŞTIRILACAK!

-- =========================================================
-- 1. ADIM: TEMİZLİK (SCHEMA RESET) - DİKKAT: TÜM VERİLER SİLİNİR!
-- =========================================================
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
GRANT ALL ON SCHEMA public TO postgres;
GRANT ALL ON SCHEMA public TO public;

-- =========================================================
-- 2. ADIM: TABLOLARIN OLUŞTURULMASI
-- =========================================================

-- 1. ROLE (Roller)
CREATE TABLE Roles (
    RoleID SERIAL PRIMARY KEY,
    RoleName VARCHAR(50)
);

-- 2. DOOR MODE (Kapı Modları)
CREATE TABLE DoorMode (
    ModeID SERIAL PRIMARY KEY,
    ModeName VARCHAR(50)
);

-- 3. DOOR GROUPS (Kapı Grupları)
CREATE TABLE DoorGroups (
    GroupID SERIAL PRIMARY KEY,
    GroupName VARCHAR(50)
);

-- 4. USERS (Kullanıcılar)
CREATE TABLE Users (
    UserID SERIAL PRIMARY KEY,
    UserFirstname VARCHAR(50),
    UserSurname VARCHAR(50),
    UserPassword VARCHAR(255),
    Email VARCHAR(100),
    Status BOOLEAN DEFAULT TRUE,
    CreatedAt TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    IsVerified BOOLEAN DEFAULT FALSE,
    RolesRoleID INTEGER -- FK
);

-- 5. USER LOGINS (Kullanıcı Giriş - Dış Kaynak)
CREATE TABLE UserLogins (
    OAuthProvider VARCHAR(20),
    OAuthID VARCHAR(255),
    UsersUserID INTEGER, -- FK
    PRIMARY KEY (OAuthProvider, OAuthID)
);

-- 6. DOORS (Kapılar)
CREATE TABLE Doors (
    DoorID SERIAL PRIMARY KEY,
    DoorName VARCHAR(50),
    IPAdress VARCHAR(50),
    HeartbeatStatus BOOLEAN DEFAULT FALSE,
    LastUpdate TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    DoorGroupsGroupID INTEGER, -- FK
    DoorModeModeID INTEGER,    -- FK
    PassiveState VARCHAR(20) DEFAULT 'CLOSED'
);

-- 7. ROLE_DOORS_PERMISSION (Rol Kapı Yetkisi)
CREATE TABLE Users_Doors_Permission (
    DoorsDoorID INTEGER, -- FK
    UserUserID INTEGER,  -- FK
    Permission BOOLEAN DEFAULT FALSE,
    PRIMARY KEY (DoorsDoorID, UserUserID)
);

-- 8. DOOR SENSOR (Kapı Sensörü)
CREATE TABLE DoorSensor (
    SensorID SERIAL PRIMARY KEY,
    IsEnable BOOLEAN DEFAULT TRUE,
    SensorType VARCHAR(50),
    SensorSide VARCHAR(50),
    DoorsDoorID INTEGER -- FK
);

-- 9. DOOR SETTINGS (Kapı Ayarları)
CREATE TABLE DoorSettings (
    DoorSettingID SERIAL PRIMARY KEY,
    SpeedOpen INTEGER DEFAULT 50,
    SpeedClose INTEGER DEFAULT 40,
    WaitTime INTEGER DEFAULT 5,
    DoorsDoorID INTEGER -- FK
);

-- 10. DOOR STATUS LOGS (Kapı Durum Logları)
CREATE TABLE DoorStatusLogs (
    DoorStatusLogID SERIAL PRIMARY KEY,
    OldStatus VARCHAR(100),
    NewStatus VARCHAR(100),
    Timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    Severity VARCHAR(10) DEFAULT 'INFO',
    DoorsDoorID INTEGER, -- FK
    UsersUserID INTEGER  -- FK
);

-- 11. USER LOGS (Kullanıcı Logları)
CREATE TABLE UserLogs (
    UserLogID SERIAL PRIMARY KEY,
    Action VARCHAR(255),
    Timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UsersUserID INTEGER -- FK
);

-- 12. DOOR MAINTENANCE LOG (Kapı Bakım Logları)
CREATE TABLE DoorMaintenanceLog (
    MaintenanceID SERIAL PRIMARY KEY,
    InstallationDate DATE,
    LastMaintenanceDate DATE,
    FaultRecord VARCHAR(255),
    MaintenanceType VARCHAR(50),
    DoorsDoorID INTEGER -- FK
);

-- 13. SCHEDULE (Zamanlama)
CREATE TABLE Schedule (
    ScheduleID SERIAL PRIMARY KEY,
    ScheduleName VARCHAR(255),
    StartTime TIME,
    EndTime TIME,
    ActiveDays VARCHAR(50),
    IsActive BOOLEAN DEFAULT TRUE,
    SpecificDate DATE,
    ScheduleAction VARCHAR(20),
    RecurrenceType VARCHAR(20) DEFAULT 'none',
    TargetSpeedOpen INT DEFAULT NULL,
    TargetSpeedClose INT DEFAULT NULL,
    TargetWaitTime INT DEFAULT NULL,
    UsersUserID INTEGER,       -- FK
    DoorsDoorID INTEGER,       -- FK
    DoorGroupsGroupID INTEGER, -- FK
    DoorModeModeID INTEGER     -- FK
);

-- =========================================================
-- 3. ADIM: FOREIGN KEY (İLİŞKİ) TANIMLARI
-- =========================================================

-- Users İlişkileri
ALTER TABLE Users ADD CONSTRAINT fk_users_role FOREIGN KEY (RolesRoleID) REFERENCES Roles(RoleID);

-- UserLogins İlişkileri
ALTER TABLE UserLogins ADD CONSTRAINT fk_userlogins_user FOREIGN KEY (UsersUserID) REFERENCES Users(UserID);

-- Doors İlişkileri
ALTER TABLE Doors ADD CONSTRAINT fk_doors_group FOREIGN KEY (DoorGroupsGroupID) REFERENCES DoorGroups(GroupID);
ALTER TABLE Doors ADD CONSTRAINT fk_doors_mode FOREIGN KEY (DoorModeModeID) REFERENCES DoorMode(ModeID);

-- Role_Doors_Permission İlişkileri
ALTER TABLE Users_Doors_Permission ADD CONSTRAINT fk_rdp_role FOREIGN KEY (UserUserID) REFERENCES Users(UserID);
ALTER TABLE Users_Doors_Permission ADD CONSTRAINT fk_rdp_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);

-- Alt Tablo İlişkileri (Sensör, Ayar, Loglar)
ALTER TABLE DoorSensor ADD CONSTRAINT fk_sensor_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);
ALTER TABLE DoorSettings ADD CONSTRAINT fk_settings_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);
ALTER TABLE DoorMaintenanceLog ADD CONSTRAINT fk_maintenance_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);

-- Log İlişkileri
ALTER TABLE DoorStatusLogs ADD CONSTRAINT fk_statuslog_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);
ALTER TABLE DoorStatusLogs ADD CONSTRAINT fk_statuslog_user FOREIGN KEY (UsersUserID) REFERENCES Users(UserID);
ALTER TABLE UserLogs ADD CONSTRAINT fk_userlog_user FOREIGN KEY (UsersUserID) REFERENCES Users(UserID);

-- Schedule İlişkileri
ALTER TABLE Schedule ADD CONSTRAINT fk_schedule_user FOREIGN KEY (UsersUserID) REFERENCES Users(UserID);
ALTER TABLE Schedule ADD CONSTRAINT fk_schedule_door FOREIGN KEY (DoorsDoorID) REFERENCES Doors(DoorID);
ALTER TABLE Schedule ADD CONSTRAINT fk_schedule_group FOREIGN KEY (DoorGroupsGroupID) REFERENCES DoorGroups(GroupID);
ALTER TABLE Schedule ADD CONSTRAINT fk_schedule_mode FOREIGN KEY (DoorModeModeID) REFERENCES DoorMode(ModeID);

-- =========================================================
-- 4. ADIM: TETİKLEYİCİLER (TRIGGERS) - GÜVENLİ VERSİYON
-- =========================================================

-- 1. Fonksiyon: SADECE LastUpdate'i değiştir
CREATE OR REPLACE FUNCTION update_last_modified_column()
RETURNS TRIGGER AS $$
BEGIN
   -- SADECE LastUpdate alanını değiştir, diğerlerine dokunma!
   NEW.LastUpdate = NOW();
   RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Trigger: Doors tablosuna bağlama
CREATE TRIGGER trg_update_door_timestamp
BEFORE UPDATE ON Doors
FOR EACH ROW
EXECUTE FUNCTION update_last_modified_column();

-- =========================================================
-- 5. ADIM: SAKLI YORDAMLAR (STORED PROCEDURES)
-- =========================================================

CREATE OR REPLACE PROCEDURE sp_add_maintenance_log(
    p_door_id INT,
    p_person_name VARCHAR,
    p_type VARCHAR
)
LANGUAGE plpgsql
AS $$
BEGIN
    INSERT INTO DoorMaintenanceLog (
        DoorsDoorID, 
        LastMaintenanceDate,
        InstallationDate,
        MaintenanceType, 
        FaultRecord
    ) VALUES (
        p_door_id, 
        CURRENT_DATE,
        CURRENT_DATE,
        p_type, 
        p_person_name
    );
    COMMIT;
END;
$$;

CREATE OR REPLACE FUNCTION sp_get_pending_schedules()
RETURNS TABLE (
    SchedID INT,
    TargetDoorID INT,
    TargetGroupID INT,
    TargetModeID INT,
    TargetSpeedOpen INT,   
    TargetSpeedClose INT,  
    TargetWaitTime INT,    
    ActionType VARCHAR
) 
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT 
        s.ScheduleID,
        s.DoorsDoorID,
        s.DoorGroupsGroupID,
        s.DoorModeModeID,
        s.TargetSpeedOpen,
        s.TargetSpeedClose,
        s.TargetWaitTime,
        s.ScheduleAction
    FROM Schedule s
    WHERE 
        s.IsActive = TRUE 
        AND 
        (
            (s.RecurrenceType = 'weekly' 
             AND s.ActiveDays LIKE '%' || TRIM(TO_CHAR(CURRENT_DATE, 'Day')) || '%'
             AND TO_CHAR(s.StartTime, 'HH24:MI') = TO_CHAR(CURRENT_TIME::TIME, 'HH24:MI'))
            OR
            (s.RecurrenceType = 'none' 
             AND s.SpecificDate = CURRENT_DATE 
             AND TO_CHAR(s.StartTime, 'HH24:MI') = TO_CHAR(CURRENT_TIME::TIME, 'HH24:MI'))
        );
END;
$$;

-- =========================================================
-- 6. ADIM: TEMEL VERİLER (SADECE İLK KURULUMDA)
-- =========================================================

-- 1. ROLLER VE MODLAR
INSERT INTO Roles (RoleName) VALUES ('User'), ('Admin'), ('SuperAdmin'), ('TechnicalStaff');
INSERT INTO DoorMode (ModeName) VALUES ('Oto'), ('Manuel'), ('Serbest'), ('Pasif'), ('Test');

-- 2. KULLANICILAR (SADECE TEMEL KULLANICILAR)
INSERT INTO Users (UserFirstname, UserSurname, Email, UserPassword, RolesRoleID, IsVerified) VALUES 
('Şükrü', 'Görgülü', 'sukru@aldoor.com', '1234', 3, TRUE),   -- SuperAdmin
('Merve', 'Yılmaz', 'merve@aldoor.com', '1234', 1, TRUE),     -- User
('Ahmet', 'Teknik', 'ahmet@aldoor.com', '1234', 4, TRUE);     -- TechnicalStaff

-- 3. KAPI GRUPLARI
INSERT INTO DoorGroups (GroupName) VALUES 
('Genel'),
('Zemin Kat Girişleri'), 
('1. Kat Ofisler'), 
('Ar-Ge Laboratuvarı'), 
('Depo ve Sevkiyat');

-- 4. 2 ÖRNEK KAPI (GERÇEK KAPILARI PANELDEN EKLEYECEKSİNİZ)
INSERT INTO Doors (DoorName, IPAdress, HeartbeatStatus, DoorModeModeID, DoorGroupsGroupID) VALUES 
('Örnek Kapı 1', '192.168.1.100', TRUE, 1, 1),
('Örnek Kapı 2', '192.168.1.101', TRUE, 1, 1);

-- 5. AYARLAR
INSERT INTO DoorSettings (DoorsDoorID, SpeedOpen, SpeedClose, WaitTime) VALUES 
(1, 50, 40, 5),
(2, 60, 50, 3);

-- =========================================================
-- SON: KONTROL MESAJI
-- =========================================================
SELECT '✅ VERİTABANI KURULUMU TAMAMLANDI!' AS message;
SELECT '⚠️  DİKKAT: Bu script sadece ilk kurulumda çalıştırılmalıdır.' AS warning;
SELECT '📊 Tablo durumu:' AS info;
SELECT '   - ' || COUNT(*) || ' kapı' FROM Doors;
SELECT '   - ' || COUNT(*) || ' kullanıcı' FROM Users;
SELECT '   - ' || COUNT(*) || ' rol' FROM Roles;