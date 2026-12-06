# ESP32 Smart Door - Friend Setup Guide

Use this guide to connect an ESP32 to the Smart Door Expo app.

You will need:

- An ESP32 board
- A servo motor
- A Wi-Fi network
- A WebSocket-capable MQTT broker
- VS Code with the PlatformIO extension
- An MQTT broker username and password

## 1. Hardware connections

| Component | ESP32 pin |
|---|---|
| Servo signal | GPIO 18 |
| Physical button | GPIO 4 |
| Buzzer signal | GPIO 19 |
| Locked LED | GPIO 25 |
| Unlocked LED | GPIO 26 |

Connect component grounds to the ESP32 ground. Supply the servo from a suitable 5 V source and share ground with the ESP32.

## 2. Add the ESP32 libraries

Open `platformio.ini` and add PubSubClient:

```ini
lib_deps =
    knolleary/PubSubClient
    madhephaestus/ESP32Servo @ ^3.0.5
    bblanchery/ArduinoJson @ ^7
```

ArduinoJson is optional for the minimal examples below, but is useful if you need to parse MQTT JSON messages.

## 3. Use the correct MQTT topics

The app and ESP32 must use the same device ID and topics.

Default device ID:

```text
esp32-door-01
```

Topics:

```text
Command topic: doorlock/esp32-door-01/cmd
Status topic:  doorlock/esp32-door-01/status
```

The app publishes commands to the command topic:

```json
{"action":"LOCK"}
```

```json
{"action":"UNLOCK"}
```

The ESP32 publishes status to the status topic:

```json
{"locked":true,"angle":0,"source":"ESP32","alert":null}
```

```json
{"locked":false,"angle":90,"source":"ESP32","alert":"Door left unlocked"}
```

Do not publish status to the command topic or command to the status topic.

## 4. Configure the app

Open:

```text
smart_door_expo/src/app/index.tsx
```

Replace these values near the top of the file:

```tsx
const DEVICE_ID = "esp32-door-01";

const BROKER_WSS_URL = "wss://YOUR_BROKER_HOST:8884/mqtt";
const MQTT_USERNAME = "YOUR_MQTT_USERNAME";
const MQTT_PASSWORD = "YOUR_MQTT_PASSWORD";
```

Rules:

- `BROKER_WSS_URL` must start with `wss://` and end with `/mqtt`.
- Use the broker's WSS port, usually `8884`.
- If broker credentials are not required, keep them as empty strings.
- Keep `DEVICE_ID` and both topic names identical to the firmware.

Example:

```tsx
const DEVICE_ID = "esp32-door-01";
const BROKER_WSS_URL = "wss://example.hivemq.cloud:8884/mqtt";
const MQTT_USERNAME = "smartdoor";
const MQTT_PASSWORD = "your-password";
```

## 5. Configure the ESP32 firmware

Replace the Wi-Fi, broker, and device values in `src/main.cpp`.

You need the following includes:

```cpp
#include <WiFi.h>
#include <PubSubClient.h>
```

Create a Wi-Fi client and MQTT client:

```cpp
WiFiClientSecure wifiClient;
PubSubClient mqtt(wifiClient);

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

const char* MQTT_HOST = "YOUR_BROKER_HOST";
const uint16_t MQTT_PORT = 8883;
const char* MQTT_USERNAME = "YOUR_MQTT_USERNAME";
const char* MQTT_PASSWORD = "YOUR_MQTT_PASSWORD";

const char* CMD_TOPIC = "doorlock/esp32-door-01/cmd";
const char* STATUS_TOPIC = "doorlock/esp32-door-01/status";
```

For HiveMQ Cloud and similar TLS brokers, set the ESP32 TLS certificate verification:

```cpp
wifiClient.setInsecure();
```

For production, replace `setInsecure()` with the broker's real root certificate.

Your MQTT callback should accept LOCK and UNLOCK commands:

```cpp
void mqttCallback(char* topic, byte* payload, unsigned int length) {
  String message;

  for (unsigned int i = 0; i < length; i++) {
    message += (char)payload[i];
  }

  message.trim();

  if (message.indexOf("\"UNLOCK\"") >= 0) {
    setDoorState(false, "APP");
  } else if (message.indexOf("\"LOCK\"") >= 0) {
    setDoorState(true, "APP");
  }
}
```

Publish status whenever the door state changes:

```cpp
void publishDoorStatus(const char* alert = nullptr) {
  String status =
    "{\"locked\":" + String(isLocked ? "true" : "false") +
    ",\"angle\":" + String(isLocked ? LOCKED_ANGLE : UNLOCKED_ANGLE) +
    ",\"source\":\"ESP32\"";

  if (alert != nullptr) {
    status += ",\"alert\":\"";
    status += alert;
    status += "\"";
  } else {
    status += ",\"alert\":null";
  }

  status += "}";
  mqtt.publish(STATUS_TOPIC, status.c_str(), true);
}
```

Connect to Wi-Fi and MQTT in `setup()`:

```cpp
void setup() {
  Serial.begin(115200);

  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(250);
  }

  wifiClient.setInsecure();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(mqttCallback);

  // Existing servo, button, buzzer, and LED setup stays below.
}
```

Call this function from `loop()`:

```cpp
void mqttLoop() {
  if (!mqtt.connected()) {
    mqtt.setServer(MQTT_HOST, MQTT_PORT);

    String clientId = "esp32-door-" + String((uint32_t)ESP.getEfuseMac(), HEX);

    if (mqtt.connect(
          clientId.c_str(),
          MQTT_USERNAME,
          MQTT_PASSWORD)) {
      mqtt.subscribe(CMD_TOPIC);
      publishDoorStatus();
    } else {
      delay(2000);
      return;
    }
  }

  mqtt.loop();
}
```

Add `mqttLoop();` to the end of `loop()`.

Call `publishDoorStatus()` every time `setDoorState()` finishes, and call it for warning alerts.

## 6. Broker requirements

The broker must provide both:

- TLS MQTT for the ESP32, usually port `8883`
- MQTT over WebSockets TLS for Expo, usually port `8884`

The broker must allow both the app and ESP32 to:

- Publish to `doorlock/esp32-door-01/status`
- Subscribe to `doorlock/esp32-door-01/status`
- Publish to `doorlock/esp32-door-01/cmd`
- Subscribe to `doorlock/esp32-door-01/cmd`

If a broker dashboard provides ACL controls, give the app and ESP32 permissions for those topics.

## 7. Start the app

From the `smart_door_expo` folder:

```bash
npm install
npx expo start
```

Scan the QR code with Expo Go, then confirm the app displays `Connected`.

## 8. Test the system

1. Upload the firmware to the ESP32.
2. Open the Serial Monitor at `115200`.
3. Confirm the ESP32 connects to Wi-Fi.
4. Confirm the app displays `Connected`.
5. Press `Unlock` in the app.
6. Confirm the ESP32 publishes a status update and moves the servo to `90°`.
7. Press `Lock`.
8. Confirm the servo moves to `0°`.

The 10-second auto-relock behavior must be implemented in the existing `handleAutoRelock()` function. Status publication should be added after any locked/unlocked state change.

## 9. Troubleshooting

### App stays disconnected

- Confirm the broker WSS URL starts with `wss://`.
- Confirm port `8884` is correct for the broker.
- Confirm the broker username and password are correct.
- Confirm the broker ACL permits the app.
- Confirm the phone and ESP32 have internet access.

### ESP32 stays disconnected

- Check Wi-Fi credentials.
- Check MQTT host and port.
- Confirm the broker allows port `8883`.
- Confirm MQTT username/password permissions.
- Open the Serial Monitor and check for a connection failure code.

### App sends a command but the door does not move

- Confirm the ESP32 subscribed to `doorlock/esp32-door-01/cmd`.
- Confirm the app and ESP32 use the same device ID.
- Confirm the broker forwards published commands.
- Check that MQTT `mqttLoop()` runs in the ESP32 `loop()`.
- Check that `mqttCallback()` calls `setDoorState()`.

### State is incorrect

- Confirm the ESP32 publishes JSON after every state change.
- Confirm `locked` is a boolean.
- Confirm `angle` is a number.
- Restart Expo Go after changing broker settings.
