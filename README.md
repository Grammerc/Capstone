# Smart Door Expo App

Companion app for the ESP32 smart door lock (CPE461 capstone). It shows the lock state, lets you lock and unlock the door, and lists door alerts: doorbell rings, knocks, shaking (security lockout), lockdown changes and auto-locks.

## How it connects

```
App  <->  EMQX Cloud broker  <->  ESP32  <->  AWS IoT Core
```

The course AWS account can't use Cognito, so the app can't sign in to AWS IoT directly. The app talks to a free EMQX Cloud Serverless broker instead, and the ESP32 (firmware v3.0 and newer) is connected to both EMQX and AWS IoT.

| Topic | Direction | Payload |
|---|---|---|
| `doorlock/esp32-door-01/cmd` | app -> ESP32 | `{"action":"LOCK"}`, `"UNLOCK"`, `"STATUS"`, `"RESET"` |
| `doorlock/esp32-door-01/status` | ESP32 -> app (retained) | `{"locked":true,"angle":0,"lockdown":false,"tamperLock":false,"tamperLockSeconds":0,"source":"ESP32"}` |
| `doorlock/esp32-door-01/events` | ESP32 -> app | `{"event":"doorbell"}`, `"knock"`, `"tamper"`, `"tamper_lock_off"`, `"lockdown_on"`, `"lockdown_off"`, `"unlock_denied"`, `"auto_relock"` |
| `doorlock/esp32-door-01/online` | ESP32 -> app (retained, last will) | `true` while the ESP32 is connected, `false` when it drops off |

## Setup

1. In `src/app/index.tsx`, set `MQTT_PASSWORD` to the password of the `door-app` user in EMQX (Access Control > Client Authentication). The broker address is already filled in.
2. Install and start:

```bash
npm install
npx expo start
```

3. Open the app in Expo Go, or press `w` for the web version. The chip in the top right shows `Online` once the app and the door are both connected, and `Door offline` if the ESP32 has dropped off.

Don't commit the real broker password to a public repository.

## Testing

- Unlock from the app: the servo turns to 90°, the panel turns brass and the door locks itself again after 10 s.
- Press button 1 at the door: the panel updates and "Last update" says it was the button.
- Press the doorbell button (button 3): the buzzer plays a ding-dong and "Someone rang the doorbell" appears.
- Knock once near the sound sensor: "Someone knocked on the door" appears. Three or more identical alerts in a row are bundled as one row with a count; tap it to see every time.
- Shake the tilt sensor hard while locked: the security lockout starts (60 s). Unlocking is blocked until it runs out, the panic button at the door is pressed, or you tap "Reset lockout".
- Press button 2 (lockdown): unlocking from the app is turned off until it is pressed again.
