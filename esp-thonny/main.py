# simple_door.py - DHT sensörü olmadan
import network
import time
import json
from umqtt.simple import MQTTClient
from machine import Pin

# WiFi Ayarları
WIFI_SSID = "Wi-Fi"
WIFI_PASSWORD = "password"

# MQTT Ayarları
MQTT_BROKER = "broker.emqx.io"
MQTT_PORT = 1883

# Kapı Ayarları
DOOR_ID = 1
CURRENT_MODE = 1
SPEED_OPEN = 50
WAIT_TIME = 5
DOOR_STATUS = "CLOSED"

# Topic'ler
STATUS_TOPIC = "albayrak/doors/{}/status".format(DOOR_ID)
HEARTBEAT_TOPIC = "albayrak/doors/{}/heartbeat".format(DOOR_ID)
COMMAND_TOPIC = "albayrak/doors/{}/command".format(DOOR_ID)

# Pinler
LED_PIN = 2  # ESP8266 dahili LED (D4)

def setup_wifi():
    sta_if = network.WLAN(network.STA_IF)
    sta_if.active(True)
    
    if not sta_if.isconnected():
        print("WiFi'ye bağlanıyor...")
        sta_if.connect(WIFI_SSID, WIFI_PASSWORD)
        
        for _ in range(20):  # 10 saniye timeout
            if sta_if.isconnected():
                break
            time.sleep(0.5)
            print(".", end="")
    
    if sta_if.isconnected():
        print("\nBağlandı! IP:", sta_if.ifconfig()[0])
    else:
        print("\nWiFi bağlantı hatası!")
    
    return sta_if

def mqtt_callback(topic, msg):
    global CURRENT_MODE, SPEED_OPEN, WAIT_TIME
    
    try:
        topic_str = topic.decode('utf-8')
        msg_str = msg.decode('utf-8')
        
        print("MQTT Mesajı: {}".format(msg_str))
        
        data = json.loads(msg_str)
        command = data.get("command", "")
        
        if command == "SET_MODE":
            CURRENT_MODE = data.get("mode", CURRENT_MODE)
            print("Yeni Mod: {}".format(CURRENT_MODE))
            
            if "speed" in data:
                SPEED_OPEN = data["speed"]
            
            if "waitTime" in data:
                WAIT_TIME = data["waitTime"]
            
            send_status()
            blink_led(3)  # 3 kez yanıp sönsün
            
    except Exception as e:
        print("Callback hatası:", e)

def send_status():
    try:
        data = {
            "doorID": DOOR_ID,
            "mode": CURRENT_MODE,
            "speed": SPEED_OPEN,
            "waitTime": WAIT_TIME,
            "status": DOOR_STATUS,
            "timestamp": time.ticks_ms()
        }
        
        client.publish(STATUS_TOPIC.encode(), json.dumps(data).encode())
        print("Status gönderildi")
        
    except Exception as e:
        print("Status gönderme hatası:", e)

def send_heartbeat():
    try:
        data = {
            "doorID": DOOR_ID,
            "alive": True,
            "timestamp": time.ticks_ms(),
            "mode": CURRENT_MODE
        }
        
        client.publish(HEARTBEAT_TOPIC.encode(), json.dumps(data).encode())
        print("💓 Heartbeat")
        
    except Exception as e:
        print("Heartbeat hatası:", e)

def blink_led(times=1):
    led = Pin(LED_PIN, Pin.OUT)
    for _ in range(times):
        led.value(0)  # Aç (ESP8266'da LOW = Açık)
        time.sleep(0.2)
        led.value(1)  # Kapat
        time.sleep(0.2)

# Ana program
print("ESP8266 Kapı Kontrolü Başlıyor...")

wifi = setup_wifi()
if not wifi.isconnected():
    print("WiFi bağlantısı yok, çıkılıyor...")
    import sys
    sys.exit()

# MQTT Client
client = MQTTClient("ESP8266-Door-{}".format(DOOR_ID), MQTT_BROKER, port=MQTT_PORT)
client.set_callback(mqtt_callback)

try:
    client.connect()
    client.subscribe(COMMAND_TOPIC.encode())
    print("MQTT'ye bağlandı ve abone olundu")
    blink_led(2)
    
except Exception as e:
    print("MQTT bağlantı hatası:", e)
    import sys
    sys.exit()

# İlk durum
send_status()

# Ana döngü
last_heartbeat = time.ticks_ms()
last_status = time.ticks_ms()

while True:
    try:
        client.check_msg()
        
        current_time = time.ticks_ms()
        
        # Her 10 saniyede heartbeat
        if time.ticks_diff(current_time, last_heartbeat) > 10000:
            send_heartbeat()
            last_heartbeat = current_time
        
        # Her 30 saniyede status
        if time.ticks_diff(current_time, last_status) > 30000:
            send_status()
            last_status = current_time
        
        time.sleep(0.1)
        
    except Exception as e:
        print("Döngü hatası:", e)
        time.sleep(5)

