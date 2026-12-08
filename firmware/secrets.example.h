// secrets.example.h - template for secrets.h (this file IS committed to GitHub)
//
// How to use:
//   1. Copy this file into the same folder as your sketch's .ino
//   2. Rename the copy to secrets.h
//   3. Fill in the real values below
// secrets.h is in .gitignore, so your passwords never go to GitHub.
#pragma once
#include <Arduino.h>

// ---- Wi-Fi (the network the ESP32 joins at the door) ----
const char WIFI_SSID[]     = "YOUR_WIFI_NAME";
const char WIFI_PASSWORD[] = "YOUR_WIFI_PASSWORD";

// ---- EMQX Cloud broker (ESP32 uses TLS MQTT on port 8883) ----
const char MQTT_HOST[]     = "YOUR_BROKER_HOST";   // e.g. xxxxxxxx.ala.asia-southeast1.emqxsl.com
const uint16_t MQTT_PORT   = 8883;
const char MQTT_USERNAME[] = "YOUR_ESP32_BROKER_USER";
const char MQTT_PASSWORD[] = "YOUR_ESP32_BROKER_PASSWORD";
