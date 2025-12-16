-- DML-LoadData.sql
-- BU SCRIPT MEVCUT VERİLERE DOKUNMAZ, SADECE EKSİK VERİLERİ EKLER

-- =========================================================
-- 1. EKSİK KAPILARI KONTROL ET VE EKLE
-- =========================================================
DO $$
DECLARE
    max_door_id INTEGER;
BEGIN
    -- Mevcut maksimum DoorID'yi bul
    SELECT COALESCE(MAX(DoorID), 0) INTO max_door_id FROM Doors;
    
    -- Eğer 6'dan az kapı varsa ekle
    IF max_door_id < 6 THEN
        -- Kapı 3
        IF NOT EXISTS (SELECT 1 FROM Doors WHERE DoorID = 3) THEN
            INSERT INTO Doors (DoorID, DoorName, IPAdress, HeartbeatStatus, DoorModeModeID, DoorGroupsGroupID) 
            VALUES (3, 'CEO Ofisi', '192.168.2.50', TRUE, 2, 2);
            
            INSERT INTO DoorSettings (DoorsDoorID, SpeedOpen, SpeedClose, WaitTime) 
            VALUES (3, 40, 40, 10);
        END IF;
        
        -- Kapı 4
        IF NOT EXISTS (SELECT 1 FROM Doors WHERE DoorID = 4) THEN
            INSERT INTO Doors (DoorID, DoorName, IPAdress, HeartbeatStatus, DoorModeModeID, DoorGroupsGroupID) 
            VALUES (4, 'Server Odası', '192.168.3.99', TRUE, 4, 3);
            
            INSERT INTO DoorSettings (DoorsDoorID, SpeedOpen, SpeedClose, WaitTime) 
            VALUES (4, 30, 30, 2);
        END IF;
        
        -- Kapı 5
        IF NOT EXISTS (SELECT 1 FROM Doors WHERE DoorID = 5) THEN
            INSERT INTO Doors (DoorID, DoorName, IPAdress, HeartbeatStatus, DoorModeModeID, DoorGroupsGroupID) 
            VALUES (5, 'Acil Çıkış Z-1', '192.168.1.99', TRUE, 3, 1);
            
            INSERT INTO DoorSettings (DoorsDoorID, SpeedOpen, SpeedClose, WaitTime) 
            VALUES (5, 100, 100, 30);
        END IF;
        
        -- Kapı 6
        IF NOT EXISTS (SELECT 1 FROM Doors WHERE DoorID = 6) THEN
            INSERT INTO Doors (DoorID, DoorName, IPAdress, HeartbeatStatus, DoorModeModeID, DoorGroupsGroupID) 
            VALUES (6, 'Yükleme Rampası', '192.168.4.10', FALSE, 2, 4);
        END IF;
        
        RAISE NOTICE '✅ Eksik kapılar eklendi';
    ELSE
        RAISE NOTICE 'ℹ️  Tüm kapılar mevcut';
    END IF;
END $$;

-- =========================================================
-- 2. SENSÖR VERİLERİNİ KONTROL ET
-- =========================================================
DO $$
BEGIN
    -- Kapı 1 için sensörler
    IF NOT EXISTS (SELECT 1 FROM DoorSensor WHERE DoorsDoorID = 1) THEN
        INSERT INTO DoorSensor (DoorsDoorID, SensorSide, SensorType, IsEnable) VALUES 
        (1, 'İç Taraf', 'Serbest', TRUE), (1, 'İç Taraf', 'Yetkili', FALSE),
        (1, 'Dış Taraf', 'Serbest', FALSE), (1, 'Dış Taraf', 'Yetkili', TRUE);
    END IF;
    
    -- Diğer kapılar için varsayılan sensörler
    FOR door_id IN 2..6 LOOP
        IF NOT EXISTS (SELECT 1 FROM DoorSensor WHERE DoorsDoorID = door_id) THEN
            INSERT INTO DoorSensor (DoorsDoorID, SensorSide, SensorType, IsEnable) VALUES 
            (door_id, 'İç Taraf', 'Serbest', TRUE), 
            (door_id, 'Dış Taraf', 'Yetkili', TRUE);
        END IF;
    END LOOP;
    
    RAISE NOTICE '✅ Sensör verileri kontrol edildi';
END $$;

-- =========================================================
-- 3. LOG VERİLERİNİ KONTROL ET
-- =========================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM DoorStatusLogs LIMIT 1) THEN
        INSERT INTO DoorStatusLogs (DoorsDoorID, OldStatus, NewStatus, Severity, Timestamp, UsersUserID) VALUES 
        (1, 'Pasif', 'Oto', 'Info', NOW() - INTERVAL '1 hour', 1),
        (1, 'Oto', 'Manuel', 'Warning', NOW() - INTERVAL '2 hours', 2),
        (2, 'Oto', 'Pasif', 'Info', NOW() - INTERVAL '30 minutes', 1),
        (4, 'Pasif', 'Pasif', 'Critical', NOW() - INTERVAL '10 minutes', 1);
        
        RAISE NOTICE '✅ Örnek log verileri eklendi';
    END IF;
END $$;

-- =========================================================
-- 4. BAKIM LOGLARINI KONTROL ET
-- =========================================================
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM DoorMaintenanceLog LIMIT 1) THEN
        INSERT INTO DoorMaintenanceLog (DoorsDoorID, InstallationDate, LastMaintenanceDate, MaintenanceType, FaultRecord) VALUES
        (4, '2023-01-01', '2023-10-10', 'Parça Değişimi', 'Motor sürücü kartı yandı.'),
        (1, '2023-02-15', '2023-11-20', 'Periyodik Bakım', 'Genel yağlama yapıldı.');
        
        RAISE NOTICE '✅ Örnek bakım logları eklendi';
    END IF;
END $$;

-- =========================================================
-- 5. SUPERADMIN'E TÜM KAPILARA YETKİ VER
-- =========================================================
DO $$
BEGIN
    -- Tüm kapıları SuperAdmin (UserID: 1) için yetkilendir
    INSERT INTO Users_Doors_Permission (DoorsDoorID, UserUserID, Permission)
    SELECT d.DoorID, 1, TRUE
    FROM Doors d
    WHERE NOT EXISTS (
        SELECT 1 FROM Users_Doors_Permission udp 
        WHERE udp.DoorsDoorID = d.DoorID AND udp.UserUserID = 1
    )
    ON CONFLICT (DoorsDoorID, UserUserID) DO NOTHING;
    
    RAISE NOTICE '✅ SuperAdmin yetkileri güncellendi';
END $$;

-- =========================================================
-- 6. SON DURUM RAPORU
-- =========================================================
SELECT '📊 VERİTABANI DURUM RAPORU' AS title;
SELECT '   Kapı Sayısı: ' || COUNT(*) FROM Doors;
SELECT '   Aktif Kapılar: ' || COUNT(*) FROM Doors WHERE HeartbeatStatus = TRUE;
SELECT '   Kullanıcı Sayısı: ' || COUNT(*) FROM Users;
SELECT '   Log Kayıtları: ' || COUNT(*) FROM DoorStatusLogs;

select * from Doors order by DoorID