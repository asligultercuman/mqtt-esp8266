from flask import Flask, render_template, request, jsonify
import paho.mqtt.client as mqtt
import json
import threading
from datetime import datetime
import time

app = Flask(__name__)

# Kapı durumu ve mesaj geçmişi
doors = {
    "kapi_001": {
        "durum": "kapali",
        "calisma_modu": 2,
        "acilma_hizi": 50,
        "kapanma_hizi": 50,
        "bekleme_suresi": 5,
        "sensor_serbest": True,
        "sensor_yetkili": True,
        "last_seen": None,
        "ip": "0.0.0.0"
    }
}

message_history = []

class MQTTHandler:
    def __init__(self):
        self.client = mqtt.Client()
        self.setup_mqtt()
        
    def setup_mqtt(self):
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message
        self.client.connect("broker.emqx.io", 1883, 60)
        
    def on_connect(self, client, userdata, flags, rc):
        print("✅ MQTT Broker'a bağlandı")
        client.subscribe("kapi/001/status")
        client.subscribe("kapi/001/heartbeat")
        
    def on_message(self, client, userdata, msg):
        global doors, message_history
        
        try:
            topic = msg.topic
            payload = msg.payload.decode('utf-8')
            data = json.loads(payload)
            
            timestamp = datetime.now().strftime("%H:%M:%S")
            door_id = data.get("cihaz_id", "kapi_001")
            
            if topic == "kapi/001/status":
                # Kapı durumu güncelleme
                if door_id in doors:
                    doors[door_id].update({
                        "durum": data.get("durum", "kapali"),
                        "calisma_modu": data.get("calisma_modu", 2),
                        "acilma_hizi": data.get("acilma_hizi", 50),
                        "kapanma_hizi": data.get("kapanma_hizi", 50),
                        "bekleme_suresi": data.get("bekleme_suresi", 5),
                        "sensor_serbest": data.get("sensor_serbest", True),
                        "sensor_yetkili": data.get("sensor_yetkili", True),
                        "last_seen": timestamp
                    })
                    
                    # Mesaj geçmişine ekle
                    message = {
                        "timestamp": timestamp,
                        "door_id": door_id,
                        "message": f"Durum güncellendi: {data.get('durum')}",
                        "type": "status"
                    }
                    message_history.append(message)
                    
            elif topic == "kapi/001/heartbeat":
                # Heartbeat güncelleme
                if door_id in doors:
                    doors[door_id]["last_seen"] = timestamp
                    
        except Exception as e:
            print("❌ Mesaj işleme hatası:", e)
            
    def send_command(self, command, value=None):
        payload = {"komut": command}
        if value is not None:
            payload["deger"] = value
            
        self.client.publish("kapi/001/komut", json.dumps(payload))
        print(f"📤 Komut gönderildi: {command} -> {value}")

# MQTT handler'ı başlat
mqtt_handler = MQTTHandler()

@app.route('/')
def index():
    return render_template('index.html')

# API Routes
@app.route('/api/send_command', methods=['POST'])
def api_send_command():
    data = request.json
    command = data.get('command')
    value = data.get('value')
    
    if command:
        mqtt_handler.send_command(command, value)
        return jsonify({"status": "success", "message": "Komut gönderildi"})
    else:
        return jsonify({"status": "error", "message": "Geçersiz komut"})

@app.route('/api/get_door_status')
def api_get_door_status():
    return jsonify({
        "door": doors.get("kapi_001", {}),
        "message_history": message_history[-10:]  # Son 10 mesaj
    })

@app.route('/api/clear_messages')
def api_clear_messages():
    global message_history
    message_history.clear()
    return jsonify({"status": "success", "message": "Mesaj geçmişi temizlendi"})

def start_mqtt_loop():
    mqtt_handler.client.loop_forever()

if __name__ == '__main__':
    # MQTT loop'u arka planda başlat
    mqtt_thread = threading.Thread(target=start_mqtt_loop)
    mqtt_thread.daemon = True
    mqtt_thread.start()
    
    print("🚀 Web Arayüzü Başlatılıyor...")
    print("📧 http://localhost:5000")
    app.run(debug=True, host='0.0.0.0', port=5000, use_reloader=False)