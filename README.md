# Smart Door Expo App

This Expo app connects to an ESP32 smart door lock through MQTT over secure WebSockets.

## Setup the ESP32 and broker

Follow [ESP32_SETUP.md](./ESP32_SETUP.md) for complete instructions covering:

- ESP32 wiring
- MQTT broker configuration
- ESP32 firmware configuration
- Expo app broker settings
- Topic names and JSON message format
- Testing and troubleshooting

## Quick start

Update the MQTT values in `src/app/index.tsx`:

```tsx
const DEVICE_ID = "esp32-door-01";
const BROKER_WSS_URL = "wss://YOUR_BROKER_HOST:8884/mqtt";
const MQTT_USERNAME = "YOUR_MQTT_USERNAME";
const MQTT_PASSWORD = "YOUR_MQTT_PASSWORD";
```

Then install dependencies and start Expo:

```bash
npm install
npx expo start
```

Open the app in Expo Go and confirm it shows `Connected`.
