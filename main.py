# main.py — MicroPython MQTT Kapi Sistemi (OLED DÜZELTİLDİ)
import network
import time
import json
from umqtt.simple import MQTTClient
from machine import Pin, SoftI2C
import ssd1306

# WiFi ayarları
WIFI_SSID = "wifi-adi"
WIFI_PASSWORD = "sifre"

# MQTT ayarları - PUBLIC BROKER KULLANIN
MQTT_BROKER = "broker.emqx.io"
MQTT_PORT = 1883
CLIENT_ID = "nodemcu_kapi_001"
TOPIC_STATUS = "kapi/001/status"
TOPIC_COMMAND = "kapi/001/komut"

# ======= KALICI AYAR VE OLED SABİTLERİ =======
CONFIG_FILE = "config.json" # Kalıcı ayar dosyası
I2C_SCL_PIN = 5 # D1
I2C_SDA_PIN = 4 # D2
OLED_WIDTH = 128
OLED_HEIGHT = 64
# =======================================

# LED pin
led = Pin(2, Pin.OUT)  # NodeMCU built-in LED

# Kapı durumu verisi (varsayılanlar)
door_status = {
    "cihaz_id": "kapi_001",
    "calisma_modu": 2,
    "acilma_hizi": 50,
    "kapanma_hizi": 50,
    "bekleme_suresi": 5,
    "durum": "kapali", # 'acik' veya 'kapali' (Bu kalıcı olmaz)
    "sensor_serbest": True,
    "sensor_yetkili": True
}

# -------- KALICI AYAR FONKSİYONLARI --------

def load_config():
    """Ayarları config.json dosyasından yükler."""
    global door_status
    try:
        with open(CONFIG_FILE, 'r') as f:
            loaded_data = json.load(f)
            
            # Sadece kalıcı olması gereken ayarları mevcut duruma birleştir
            for key in ["calisma_modu", "acilma_hizi", "kapanma_hizi", "bekleme_suresi", "sensor_serbest", "sensor_yetkili"]:
                if key in loaded_data:
                    door_status[key] = loaded_data[key]
            
            print(f"✅ Ayarlar {CONFIG_FILE} dosyasından yüklendi.")
    except Exception as e:
        print(f"❌ Ayar dosyası yüklenemedi, varsayılanlar kullanılıyor: {e}")
        
def save_config():
    """Kalıcı ayarları config.json dosyasına kaydeder."""
    try:
        # Sadece kalıcı olması gereken ayarları kaydet
        config_to_save = {
            "calisma_modu": door_status["calisma_modu"],
            "acilma_hizi": door_status["acilma_hizi"],
            "kapanma_hizi": door_status["kapanma_hizi"],
            "bekleme_suresi": door_status["bekleme_suresi"],
            "sensor_serbest": door_status["sensor_serbest"],
            "sensor_yetkili": door_status["sensor_yetkili"]
        }
        with open(CONFIG_FILE, 'w') as f:
            json.dump(config_to_save, f)
        print(f"💾 Ayarlar {CONFIG_FILE} dosyasına kaydedildi.")
    except Exception as e:
        print(f"❌ Ayarlar kaydedilemedi: {e}")

# -------- OLED Başlatma ve Durum Güncelleme --------
oled = None
def oled_init():
    global oled
    try:
        # Doğru pinlerle I2C başlat
        i2c = SoftI2C(scl=Pin(I2C_SCL_PIN), sda=Pin(I2C_SDA_PIN))
        # OLED ekranı başlat
        oled = ssd1306.SSD1306_I2C(OLED_WIDTH, OLED_HEIGHT, i2c, addr=0x3c) 
        print("✅ OLED başlatıldı (SCL:{} SDA:{})".format(I2C_SCL_PIN, I2C_SDA_PIN))
        
        # Başlangıç mesajını göster
        oled.fill(0)
        oled.text("SISTEM", 40, 10)
        oled.text("BASLATILIYOR", 20, 25)
        oled.text("...", 55, 40)
        oled.show()
        
        return True
    except Exception as e:
        print("❌ OLED başlatma hatası:", e)
        oled = None
        return False

def oled_display_status():
    """Door_status sözlüğündeki bilgilere göre OLED ekranı günceller."""
    if oled is None:
        print("❌ OLED yok, ekran güncellenemiyor")
        return
    
    try:
        oled.fill(0) # Ekranı temizle
        
        # 1. Satır: Başlık ve ID
        oled.text("KAPI:{}".format(door_status["cihaz_id"]), 0, 0)
        
        # 2. Satır: Ana Durum (Büyük Harfle)
        durum = door_status["durum"].upper()
        oled.text("DURUM: {}".format(durum), 0, 12)
        
        # 3. Satır: Çalışma Modu
        mod_text = "MOD: {}".format(door_status["calisma_modu"])
        oled.text(mod_text, 0, 24)
        
        # 4. Satır: Hız ve Bekleme
        hiz_text = "HIZ: %{}".format(door_status["acilma_hizi"])
        oled.text(hiz_text, 0, 36)
        
        # 5. Satır: Bekleme Süresi
        bekleme_text = "SURE: {}sn".format(door_status["bekleme_suresi"])
        oled.text(bekleme_text, 0, 48)

        oled.show()
        print("✅ OLED güncellendi: Durum={}, Mod={}".format(durum, door_status["calisma_modu"]))
        
    except Exception as e:
        print("❌ OLED güncelleme hatası:", e)

# -------- WiFi bağlantısı (OLED Entegrasyonu) --------
def connect_wifi():
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    
    if oled:
        oled.fill(0)
        oled.text("WiFi", 50, 10)
        oled.text("BAGLANIYOR", 25, 25)
        oled.text("...", 55, 40)
        oled.show()
    
    if not wlan.isconnected():
        print('WiFi baglaniyor...')
        wlan.connect(WIFI_SSID, WIFI_PASSWORD)
        
        for i in range(20):
            if wlan.isconnected():
                break
            time.sleep(0.5)
            
    if wlan.isconnected():
        print('\n✅ WiFi baglandi!')
        ip = wlan.ifconfig()[0]
        print('IP:', ip)
        led.on() # WiFi bağlandığında LED söner (NodeMCU için ters)
        
        if oled:
            oled.fill(0)
            oled.text("WiFi BAGLANDI", 10, 10)
            oled.text("IP:", 0, 25)
            oled.text(ip, 0, 37)
            oled.text("MQTT'ye BAGLAN", 0, 50)
            oled.show()
            time.sleep(2) # IP'yi göster
        
        oled_display_status() # Normal duruma geç
        return True
    else:
        print('\n❌ WiFi baglanamadi!')
        led.off()
        if oled:
             oled.fill(0)
             oled.text("WiFi HATA!", 30, 20)
             oled.text("Baglanamadi", 20, 35)
             oled.show()
        return False

# -------- MQTT callback (OLED Güncelleme Eklendi) --------
def mqtt_callback(topic, msg):
    print("📨 MQTT Mesaji:", topic, msg)
    
    try:
        message_str = msg.decode('utf-8')
        
        # JSON formatını çöz
        if message_str.startswith('{') and message_str.endswith('}'):
            message = json.loads(message_str)
        elif 'ac' in message_str:
            message = {'komut': 'ac'}
        elif 'kapat' in message_str:
            message = {'komut': 'kapat'}
        else:
            print("❌ Bilinmeyen mesaj formatı")
            return
            
        komut = message.get("komut")
        deger = message.get("deger")
        
        print(f"🎛️ Komut: {komut}, Değer: {deger}")
        
        # 1. Durum Komutları (Kalıcı değil)
        if komut == "ac":
            door_status["durum"] = "acik"
            led.off()
            print("🚪 Kapi ACILDI")
            
        elif komut == "kapat":
            door_status["durum"] = "kapali"
            led.on()
            print("🚪 Kapi KAPANDI")
        
        # 2. Ayar Komutları (Kalıcı olmalı)
        elif komut == "mod" and deger is not None:
             door_status["calisma_modu"] = int(deger)
             print(f"🔧 Mod degistirildi: {deger}")
             save_config() # Kalıcı kaydet
        
        # Hız ayar komutu
        elif komut == "hiz" and deger is not None:
             door_status["acilma_hizi"] = int(deger)
             door_status["kapanma_hizi"] = int(deger)
             print(f"🏎️ Hız degistirildi: {deger}")
             save_config() # Kalıcı kaydet
        
        # Bekleme süresi komutu
        elif komut == "bekleme_suresi" and deger is not None:
             door_status["bekleme_suresi"] = int(deger)
             print(f"⏱️ Bekleme süresi degistirildi: {deger}")
             save_config() # Kalıcı kaydet
        
        # Sensor enable/disable komutu
        elif komut == "sensor" and deger is not None:
             is_enabled = deger.lower() == 'true'
             door_status["sensor_serbest"] = is_enabled
             door_status["sensor_yetkili"] = is_enabled
             print(f"🚨 Sensor durumu degistirildi: {deger}")
             save_config() # Kalıcı kaydet
            
        # 💥 ÖNEMLİ: OLED'i her komuttan sonra güncelle!
        oled_display_status()
        
        # Durumu MQTT'ye gönder
        send_door_status()
            
    except Exception as e:
        print("❌ Mesaj isleme hatasi:", e)
        if oled:
            oled.fill(0)
            oled.text("KOMUT HATASI", 10, 25)
            oled.show()

# Kapı durumunu MQTT'ye gönder
def send_door_status():
    try:
        message = json.dumps(door_status)
        client.publish(TOPIC_STATUS, message)
        print("📤 Durum gonderildi:", message)
    except Exception as e:
        print("❌ Durum gonderilemedi:", e)

# MQTT bağlantısı
def connect_mqtt():
    global client
    
    try:
        client = MQTTClient(CLIENT_ID, MQTT_BROKER, port=MQTT_PORT)
        client.set_callback(mqtt_callback)
        client.connect()
        client.subscribe(TOPIC_COMMAND)
        print(f"✅ MQTT baglandi! Topic: {TOPIC_COMMAND}")
        
        # Bağlantı başarılı mesajı
        if oled:
            oled.fill(0)
            oled.text("MQTT BAGLANDI", 10, 20)
            oled.text("KOMUT BEKLENIYOR", 5, 35)
            oled.show()
            time.sleep(2)
        
        send_door_status()
        oled_display_status() # Normal duruma geç
        return True
        
    except Exception as e:
        print("❌ MQTT baglanti hatasi:", e)
        if oled:
            oled.fill(0)
            oled.text("MQTT HATASI", 20, 25)
            oled.text(str(e)[:20], 0, 40)
            oled.show()
        return False

# Ana program
def main():
    print("🚀 NodeMCU MQTT Kapi Sistemi Baslatiliyor...")
    
    # Ayarları yükle
    load_config() 
    
    # OLED'i başlat 
    oled_init()
        
    # WiFi bağlan
    if not connect_wifi():
        return
    
    # MQTT bağlan
    if not connect_mqtt():
        return
    
    print("✅ Sistem hazir! MQTT komutlarini bekliyor...")
    
    # Sonsuz döngü
    last_heartbeat = time.time()
    heartbeat_interval = 30 # 30 saniyede bir heartbeat
    last_display_update = time.time()
    display_update_interval = 5 # 5 saniyede bir OLED güncelle
    
    while True:
        try:
            # MQTT mesajlarını kontrol et
            client.check_msg()
            
            current_time = time.time()
            
            # Periyodik OLED güncelleme (bağlantı koparsa)
            if current_time - last_display_update > display_update_interval:
                oled_display_status()
                last_display_update = current_time
            
            # Heartbeat gönder
            if current_time - last_heartbeat > heartbeat_interval:
                heartbeat_msg = json.dumps({
                    "cihaz_id": "kapi_001",
                    "heartbeat": current_time,
                    "durum": "calisiyor",
                    "kapi_durumu": door_status["durum"],
                    "calisma_modu": door_status["calisma_modu"]
                })
                client.publish("kapi/001/heartbeat", heartbeat_msg)
                print("💓 Heartbeat gonderildi")
                last_heartbeat = current_time
            
            time.sleep(0.1)
            
        except Exception as e:
            print("❌ Ana dongu hatasi:", e)
            
            # OLED'de hata göster
            if oled:
                oled.fill(0)
                oled.text("SISTEM HATASI", 10, 20)
                oled.text("Yeniden baglaniyor", 0, 35)
                oled.show()
            
            time.sleep(5)
            
            # Yeniden bağlanmayı dene
            try:
                client.connect()
                client.subscribe(TOPIC_COMMAND)
                print("✅ Yeniden baglandi")
                oled_display_status()
            except:
                print("❌ Yeniden baglanamadi")

# Programı başlat
if __name__ == "__main__":
    main()