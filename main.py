import machine
import time
import json
from umqtt.simple import MQTTClient
import ubinascii
import network
from machine import Pin, I2C
import ssd1306

# WiFi Ayarları
WIFI_SSID = "WiFi_Adi"
WIFI_PASSWORD = "WiFi_Sifre"

# MQTT Ayarları - LOCAL broker
MQTT_BROKER = "192.168.1.100"  # veya "localhost" yerine PC IP'si
MQTT_PORT = 1883
MQTT_CLIENT_ID = "kapi_001_" + ubinascii.hexlify(machine.unique_id()).decode()

# MQTT Topic'leri
TOPIC_COMMAND = b"door/command"
TOPIC_STATUS = b"door/status"
TOPIC_NOTIFICATION = b"door/notification"

# OLED Ekran Ayarları
OLED_WIDTH = 128
OLED_HEIGHT = 64
OLED_I2C_ADDR = 0x3c

# I2C Pinleri (SDA=D2, SCL=D1)
try:
    i2c = I2C(scl=Pin(5), sda=Pin(4))  # D1=SCL, D2=SDA
    oled = ssd1306.SSD1306_I2C(OLED_WIDTH, OLED_HEIGHT, i2c, addr=OLED_I2C_ADDR)
    print("OLED ekran baslatildi")
except Exception as e:
    print("OLED hatasi:", e)
    oled = None

class DoorState:
    CLOSED = "kapali"
    OPEN = "acik"
    OPENING = "aciliyor"
    CLOSING = "kapaniyor"
    ERROR = "hata"

class DisplayManager:
    def __init__(self, oled_display):
        self.oled = oled_display
        self.start_time = time.time()
        self.clear_display()
        
    def clear_display(self):
        if self.oled:
            self.oled.fill(0)
            self.oled.show()
        
    def get_current_time(self):
        current_seconds = int(time.time() - self.start_time)
        hours = (current_seconds // 3600) % 24
        minutes = (current_seconds // 60) % 60
        seconds = current_seconds % 60
        return "{:02d}:{:02d}:{:02d}".format(hours, minutes, seconds)
        
    def show_door_status(self, door_id, state, mode, message=""):
        if not self.oled:
            print(f"OLED: {door_id} - {state} - {mode} - {message}")
            return
            
        self.oled.fill(0)
        
        # Başlık
        self.oled.text("AKILLI KAPI", 15, 0)
        self.oled.hline(0, 10, 128, 1)
        
        # Kapı ID
        self.oled.text("KAPI: " + door_id, 0, 15)
        
        # Durum
        status_text = "DURUM: " + state.upper()
        self.oled.text(status_text, 0, 25)
        
        # Mod
        mode_text = "MOD: " + mode.upper()
        self.oled.text(mode_text, 0, 35)
        
        # Mesaj (varsa)
        if message:
            if len(message) > 21:
                message = message[:21]
            self.oled.text(message, 0, 45)
        
        # Alt çizgi
        self.oled.hline(0, 55, 128, 1)
        
        # Zaman
        time_text = self.get_current_time()
        self.oled.text(time_text, 70, 56)
        
        self.oled.show()
        
    def show_connection_status(self, status, ip_address="", mqtt_status=""):
        if not self.oled:
            print(f"CONN: {status} - IP: {ip_address} - MQTT: {mqtt_status}")
            return
            
        self.oled.fill(0)
        self.oled.text("BAGLANTI DURUMU", 5, 0)
        self.oled.hline(0, 10, 128, 1)
        
        if status == "connecting":
            self.oled.text("WiFi Baglaniyor", 0, 20)
        elif status == "connected":
            self.oled.text("WiFi: BAGLANDI", 0, 20)
            if ip_address:
                short_ip = ip_address[-12:]
                self.oled.text("IP:" + short_ip, 0, 30)
        elif status == "error":
            self.oled.text("WiFi HATASI!", 0, 20)
            
        if mqtt_status:
            self.oled.text("MQTT: " + mqtt_status, 0, 45)
        else:
            self.oled.text("MQTT: TEST", 0, 45)
            
        self.oled.show()

class DoorController:
    def __init__(self, door_id, display_manager):
        self.door_id = door_id
        self.display = display_manager
        self.state = DoorState.CLOSED
        self.mode = "auto"
        
        # GPIO Pinleri
        self.led = machine.Pin(2, machine.Pin.OUT)
        self.led.on()
        
        self.update_display("Sistem baslatildi")
        
    def update_display(self, message=""):
        self.display.show_door_status(self.door_id, self.state, self.mode, message)
        
    def open_door(self):
        if self.state != DoorState.OPEN:
            self.state = DoorState.OPENING
            self.update_display("Kapi aciliyor...")
            
            self.led.off()
            time.sleep(1)
            
            self.state = DoorState.OPEN
            self.update_display("Kapi ACILDI")
            return True
        return False
        
    def close_door(self):
        if self.state != DoorState.CLOSED:
            self.state = DoorState.CLOSING
            self.update_display("Kapi kapaniyor...")
            
            self.led.on()
            time.sleep(1)
            
            self.state = DoorState.CLOSED
            self.update_display("Kapi KAPALI")
            return True
        return False
        
    def set_mode(self, new_mode):
        if new_mode in ["auto", "manual", "locked"]:
            self.mode = new_mode
            self.update_display(f"Mod: {new_mode}")
            return True
        return False
        
    def get_status(self):
        return {
            "door_id": self.door_id,
            "state": self.state,
            "mode": self.mode,
            "timestamp": time.time()
        }

class MQTTManager:
    def __init__(self):
        self.client = None
        self.display = DisplayManager(oled)
        self.door = DoorController("door_001", self.display)
        self.is_connected = False
        
    def connect_wifi(self):
        self.display.show_connection_status("connecting", mqtt_status="BEKLENIYOR")
        
        wlan = network.WLAN(network.STA_IF)
        wlan.active(True)
        
        if not wlan.isconnected():
            print('WiFi baglaniyor...')
            wlan.connect(WIFI_SSID, WIFI_PASSWORD)
            
            for i in range(20):
                if wlan.isconnected():
                    break
                time.sleep(1)
                print(f'WiFi baglanti deneme {i+1}/20')
                
        if wlan.isconnected():
            ip = wlan.ifconfig()[0]
            print('WiFi Baglandi:', ip)
            self.display.show_connection_status("connected", ip, "BAGLANIYOR")
            return True
        else:
            print('WiFi baglanti hatasi!')
            self.display.show_connection_status("error", mqtt_status="WiFi HATASI")
            return False
            
    def mqtt_callback(self, topic, msg):
        try:
            topic_str = topic.decode('utf-8')
            message = msg.decode('utf-8')
            
            print(f"📨 MQTT Mesaji Alindi: {topic_str} -> {message}")
            self.door.update_display("Komut alindi!")
            
            if topic_str == "door/command":
                data = json.loads(message)
                self.process_command(data)
                
        except Exception as e:
            print("❌ MQTT Callback Hatasi:", e)
            self.door.update_display("Komut hatasi!")
            
    def process_command(self, data):
        command = data.get("command")
        door_id = data.get("door_id")
        
        print(f"🔧 Komut isleniyor: {command} -> {door_id}")
        
        if door_id != self.door.door_id:
            print(f"❌ Yanlis kapi: {door_id}")
            return
            
        if command == "open":
            print("🚪 Ac komutu alindi")
            if self.door.open_door():
                self.publish_notification("✅ Kapi acildi", "success")
            else:
                self.publish_notification("⚠️ Kapi zaten acik", "info")
                
        elif command == "close":
            print("🚪 Kapa komutu alindi")
            if self.door.close_door():
                self.publish_notification("✅ Kapi kapandi", "success")
            else:
                self.publish_notification("⚠️ Kapi zaten kapali", "info")
                
        elif command == "set_mode":
            mode = data.get("mode", "auto")
            print(f"🔧 Mod degistir: {mode}")
            if self.door.set_mode(mode):
                self.publish_notification(f"🔧 Mod: {mode}", "success")
            else:
                self.publish_notification("❌ Mod hatasi", "error")
                
        elif command == "status":
            print("📊 Durum sorgusu")
            self.publish_status()
            
        print("✅ Komut islendi")
        
    def publish_notification(self, message, result_type="info"):
        notification = {
            "door_id": self.door.door_id,
            "message": message,
            "type": result_type,
            "timestamp": time.time()
        }
        try:
            self.client.publish(TOPIC_NOTIFICATION, json.dumps(notification))
            print(f"📢 Bildirim gonderildi: {message}")
        except Exception as e:
            print(f"❌ Bildirim gonderilemedi: {e}")
        
    def publish_status(self):
        status = self.door.get_status()
        try:
            self.client.publish(TOPIC_STATUS, json.dumps(status))
            print(f"📊 Durum gonderildi: {status}")
        except Exception as e:
            print(f"❌ Durum gonderilemedi: {e}")
        
    def connect_mqtt(self):
        print(f"🔗 MQTT Broker'a baglaniyor: {MQTT_BROKER}:{MQTT_PORT}")
        self.display.show_connection_status("connected", "", "BAGLANIYOR...")
        
        try:
            self.client = MQTTClient(MQTT_CLIENT_ID, MQTT_BROKER, port=MQTT_PORT, keepalive=30)
            self.client.set_callback(self.mqtt_callback)
            
            print("🔌 MQTT Client olusturuldu, baglanti deneniyor...")
            self.client.connect()
            print("✅ MQTT Broker'a baglandi")
            
            self.client.subscribe(TOPIC_COMMAND)
            print("✅ Komut topic'ine abone olundu")
            
            self.is_connected = True
            self.display.show_connection_status("connected", "", "BAGLANDI ✓")
            self.door.update_display("MQTT HAZIR ✓")
            
            # Test mesajı gönder
            self.publish_notification("🔌 MQTT baglantisi kuruldu", "system")
            return True
            
        except Exception as e:
            self.is_connected = False
            error_msg = f"MQTT HATASI: {str(e)}"
            print(f"❌ {error_msg}")
            self.display.show_connection_status("connected", "", "HATA!")
            self.door.update_display("MQTT HATASI")
            return False
            
    def check_connection(self):
        try:
            self.client.ping()
            return True
        except:
            return False
            
    def send_heartbeat(self):
        if self.is_connected:
            heartbeat = {
                "door_id": self.door.door_id,
                "type": "heartbeat",
                "state": self.door.state,
                "timestamp": time.time()
            }
            try:
                self.client.publish(b"door/heartbeat", json.dumps(heartbeat))
                print("💓 Heartbeat gonderildi")
            except Exception as e:
                print(f"❌ Heartbeat gonderilemedi: {e}")
                self.is_connected = False
                
    def run(self):
        print("🚀 Akilli Kapi Sistemi Baslatiliyor...")
        
        # Başlangıç ekranı
        self.display.show_door_status("SISTEM", "BASLATILIYOR", "...", "Lutfen bekleyin")
        time.sleep(2)
        
        # WiFi bağlantısı
        if not self.connect_wifi():
            print("❌ WiFi baglantisi basarisiz")
            return
            
        # MQTT bağlantısı - 3 kez dene
        for attempt in range(3):
            print(f"🔗 MQTT baglanti denemesi {attempt + 1}/3")
            if self.connect_mqtt():
                break
            time.sleep(3)
        else:
            print("❌ Tum MQTT baglanti denemeleri basarisiz")
            self.door.update_display("MQTT YOK")
            # MQTT olmadan da çalışmaya devam et
            self.door.update_display("KOMUT BEKLENIYOR")
        
        print("✅ Sistem baslatildi, ana dongu basliyor...")
        
        last_heartbeat = 0
        last_connection_check = 0
        heartbeat_interval = 10
        connection_check_interval = 5
        
        while True:
            try:
                # MQTT mesajlarını kontrol et
                if self.is_connected:
                    self.client.check_msg()
                
                current_time = time.time()
                
                # Bağlantı kontrolü
                if current_time - last_connection_check >= connection_check_interval:
                    if self.is_connected and not self.check_connection():
                        print("❌ MQTT baglantisi koptu, yeniden baglaniyor...")
                        self.is_connected = False
                        self.connect_mqtt()
                    last_connection_check = current_time
                
                # Heartbeat gönder
                if current_time - last_heartbeat >= heartbeat_interval:
                    self.send_heartbeat()
                    last_heartbeat = current_time
                
                time.sleep(0.5)
                
            except Exception as e:
                print(f"❌ Ana dongu hatasi: {e}")
                self.door.update_display("SISTEM HATASI")
                time.sleep(5)

# Uygulamayı başlat
if __name__ == "__main__":
    mqtt_manager = MQTTManager()
    mqtt_manager.run()