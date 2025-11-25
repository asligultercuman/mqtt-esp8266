from flask import Flask, render_template, request, jsonify
import paho.mqtt.client as mqtt
import json
import threading
from datetime import datetime
import time
import os

app = Flask(__name__)

# Mesaj geçmişi
message_history = []
door_status = {
    "state": "kapali",
    "mode": "auto",
    "last_update": None
}

class MQTTHandler:
    def __init__(self):
        self.client = mqtt.Client()
        self.setup_mqtt()
        
    def setup_mqtt(self):
        self.client.on_connect = self.on_connect
        self.client.on_message = self.on_message
        try:
            self.client.connect("localhost", 1883, 60)
            print("MQTT broker'a bağlanılıyor...")
        except Exception as e:
            print(f"MQTT bağlantı hatası: {e}")
        
    def on_connect(self, client, userdata, flags, rc):
        if rc == 0:
            print("✅ MQTT Broker'a bağlandı")
            client.subscribe("door/status")
            client.subscribe("door/notification")
            client.subscribe("door/heartbeat")
        else:
            print(f"❌ MQTT bağlantı hatası: {rc}")
        
    def on_message(self, client, userdata, msg):
        global door_status, message_history
        
        try:
            topic = msg.topic
            payload = msg.payload.decode('utf-8')
            data = json.loads(payload)
            
            timestamp = datetime.now().strftime("%H:%M:%S")
            
            if topic == "door/notification":
                # Bildirim mesajı
                message = {
                    "timestamp": timestamp,
                    "type": data.get("type", "info"),
                    "message": data.get("message", ""),
                    "door_id": data.get("door_id", "")
                }
                message_history.append(message)
                # Son 50 mesajı tut
                if len(message_history) > 50:
                    message_history.pop(0)
                    
                print(f"📢 Bildirim: {message['message']}")
                
            elif topic == "door/status":
                # Kapı durumu güncelleme
                door_status.update({
                    "state": data.get("state", "unknown"),
                    "mode": data.get("mode", "auto"),
                    "last_update": timestamp
                })
                print(f"🚪 Durum güncellendi: {door_status['state']}")
                
        except Exception as e:
            print("❌ Mesaj işleme hatası:", e)
            
    def send_command(self, command, mode=None):
        payload = {
            "door_id": "door_001",
            "command": command,
            "timestamp": time.time()
        }
        if mode:
            payload["mode"] = mode
            
        try:
            self.client.publish("door/command", json.dumps(payload))
            print(f"📤 Komut gönderildi: {command}")
            return True
        except Exception as e:
            print(f"❌ Komut gönderme hatası: {e}")
            return False

# MQTT handler'ı başlat
mqtt_handler = MQTTHandler()

@app.route('/')
def index():
    return render_template('index.html')

@app.route('/api/send_command', methods=['POST'])
def api_send_command():
    data = request.json
    command = data.get('command')
    mode = data.get('mode')
    
    if command:
        success = mqtt_handler.send_command(command, mode)
        if success:
            return jsonify({"status": "success", "message": "Komut gönderildi"})
        else:
            return jsonify({"status": "error", "message": "Komut gönderilemedi"})
    else:
        return jsonify({"status": "error", "message": "Geçersiz komut"})

@app.route('/api/get_status')
def api_get_status():
    return jsonify({
        "door_status": door_status,
        "message_history": message_history[-20:]  # Son 20 mesaj
    })

@app.route('/api/clear_messages')
def api_clear_messages():
    global message_history
    message_history.clear()
    return jsonify({"status": "success", "message": "Mesaj geçmişi temizlendi"})

@app.route('/api/test_command')
def api_test_command():
    """Test için hızlı komutlar"""
    test_message = {
        "timestamp": datetime.now().strftime("%H:%M:%S"),
        "type": "success",
        "message": "✅ Test: Kapı başarıyla açıldı",
        "door_id": "door_001"
    }
    message_history.append(test_message)
    return jsonify({"status": "success", "message": "Test mesajı eklendi"})

def start_mqtt_loop():
    try:
        mqtt_handler.client.loop_forever()
    except Exception as e:
        print(f"MQTT loop hatası: {e}")

if __name__ == '__main__':
    # MQTT loop'u arka planda başlat
    mqtt_thread = threading.Thread(target=start_mqtt_loop)
    mqtt_thread.daemon = True
    mqtt_thread.start()
    
    print("🚀 Flask uygulaması başlatılıyor...")
    print("📧 Web arayüzü: http://localhost:5000")
    print("⏹️  Durdurmak için Ctrl+C")
    
    # Flask uygulamasını başlat
    app.run(debug=True, host='0.0.0.0', port=5000, use_reloader=False)