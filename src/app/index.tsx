import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { connect, type MqttClient } from "mqtt";

const DEVICE_ID = "esp32-door-01";
const CMD_TOPIC = `doorlock/${DEVICE_ID}/cmd`;
const STATUS_TOPIC = `doorlock/${DEVICE_ID}/status`;

// Fill these in when connecting to your live MQTT broker (WebSockets TLS)
const BROKER_WSS_URL = "wss://YOUR_CLUSTER_HOST:8884/mqtt";
const MQTT_USERNAME = "YOUR_USERNAME";
const MQTT_PASSWORD = "YOUR_PASSWORD";

export default function App() {
  const [mqttConnected, setMqttConnected] = useState(false);
  const [isLocked, setIsLocked] = useState(true);
  const [servoAngle, setServoAngle] = useState(0);
  const [lastEvent, setLastEvent] = useState("Waiting for ESP32 status");
  const [warningMessage, setWarningMessage] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const insets = useSafeAreaInsets();

  const mqttClientRef = useRef<MqttClient | null>(null);
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearAllTimers = () => {
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
  };

  const applyDoorState = (locked: boolean, angle: number, eventText: string, warning: string | null = null) => {
    setIsLocked(locked);
    setServoAngle(angle);
    setLastEvent(eventText);
    setWarningMessage(warning);
    setIsSending(false);
  };

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    clearAllTimers();
    setWarningMessage(null);
    setIsSending(false);

    if (mqttClientRef.current) {
      mqttClientRef.current.end(true);
      mqttClientRef.current = null;
    }

    if (BROKER_WSS_URL.includes("YOUR_CLUSTER_HOST")) {
      setMqttConnected(false);
      setLastEvent("Set BROKER_WSS_URL & credentials in code to connect");
      return;
    }

    setLastEvent("Connecting to MQTT broker...");
    const client = connect(BROKER_WSS_URL, {
      username: MQTT_USERNAME,
      password: MQTT_PASSWORD,
      clean: true,
      reconnectPeriod: 3000,
    });

    mqttClientRef.current = client;

    client.on("connect", () => {
      setMqttConnected(true);
      setLastEvent("Connected to MQTT broker");
      client.subscribe(STATUS_TOPIC, { qos: 1 });
    });

    client.on("offline", () => {
      setMqttConnected(false);
      setIsSending(false);
      setLastEvent("MQTT broker offline");
    });

    client.on("message", (topic, payload) => {
      if (topic !== STATUS_TOPIC) return;
      try {
        const data = JSON.parse(payload.toString());
        if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
        const locked = Boolean(data.locked);
        const angle = typeof data.angle === "number" ? data.angle : locked ? 0 : 90;
        const source = typeof data.source === "string" ? data.source : "ESP32";
        const alert = typeof data.alert === "string" && data.alert.length > 0 ? data.alert : null;
        applyDoorState(locked, angle, `Status from ${source}`, alert);
      } catch {
        // Ignore non-JSON status payloads
      }
    });

    return () => {
      clearAllTimers();
      client.end(true);
    };
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const handleCommand = (targetLocked: boolean) => {
    clearAllTimers();
    setIsSending(true);
    setWarningMessage(null);

    const client = mqttClientRef.current;
    if (!client || !mqttConnected) {
      setIsSending(false);
      setLastEvent("MQTT not connected");
      return;
    }

    const action = targetLocked ? "LOCK" : "UNLOCK";
    client.publish(CMD_TOPIC, JSON.stringify({ action }), { qos: 1 });
    setLastEvent(`Sent ${action} command...`);

    timeoutTimerRef.current = setTimeout(() => {
      setIsSending(false);
      setLastEvent("No status reply from ESP32 yet");
    }, 5000);
  };

  const connectionText = mqttConnected ? "Connected" : "Disconnected";

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.scrollContent,
          { paddingBottom: insets.bottom + 104 },
        ]}
      >
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <View style={styles.brandMark}>
              <View style={[styles.brandMarkKey, isLocked && styles.brandMarkKeyLocked]} />
            </View>
            <View>
              <Text style={styles.appName}>Smart Door</Text>
              <Text style={styles.deviceName}>{DEVICE_ID}</Text>
            </View>
          </View>
          <View style={[styles.connectionPill, mqttConnected && styles.connectionPillLive]}>
            <View
              style={[
                styles.connectionDot,
                mqttConnected && styles.connectionDotLive,
              ]}
            />
            <Text style={styles.connectionText}>{connectionText}</Text>
          </View>
        </View>

        <View style={[styles.heroCard, isLocked ? styles.heroLocked : styles.heroUnlocked]}>
          <View style={styles.heroTopRow}>
            <View>
              <Text style={styles.heroEyebrow}>FRONT ENTRY</Text>
              <Text style={styles.heroTitle}>{isLocked ? "Door locked" : "Door unlocked"}</Text>
            </View>
            <View style={[styles.statusBadge, isLocked ? styles.statusBadgeLocked : styles.statusBadgeUnlocked]}>
              <View style={[styles.statusDot, isLocked ? styles.statusDotLocked : styles.statusDotUnlocked]} />
              <Text style={[styles.statusBadgeText, isLocked ? styles.statusTextLocked : styles.statusTextUnlocked]}>
                {isLocked ? "Secure" : "Open"}
              </Text>
            </View>
          </View>

          <View style={styles.heroLockVisual}>
            <View style={[styles.lockRing, isLocked ? styles.lockRingLocked : styles.lockRingUnlocked]}>
              <View style={styles.lockBody}>
                <View style={[styles.lockShackle, isLocked ? styles.shackleLocked : styles.shackleUnlocked]} />
                <View style={[styles.lockCore, isLocked ? styles.lockCoreLocked : styles.lockCoreUnlocked]}>
                  <View style={styles.lockKeyHole} />
                </View>
              </View>
            </View>
          </View>

          <View style={styles.heroFooter}>
            <View>
              <Text style={styles.heroFooterLabel}>Servo position</Text>
              <Text style={styles.heroFooterValue}>{servoAngle}°</Text>
            </View>
            <View style={styles.heroFooterDivider} />
            <View style={styles.heroFooterRight}>
              <Text style={styles.heroFooterLabel}>Last update</Text>
              <Text style={styles.heroFooterValue} numberOfLines={1}>{lastEvent}</Text>
            </View>
          </View>
        </View>

        {warningMessage ? (
          <View style={styles.warningBox}>
            <View style={styles.warningIcon}>
              <Text style={styles.warningIconText}>!</Text>
            </View>
            <View style={styles.warningTextWrap}>
              <Text style={styles.warningTitle}>Security warning</Text>
              <Text style={styles.warningText}>{warningMessage}</Text>
            </View>
          </View>
        ) : null}

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Door controls</Text>
          <Text style={styles.sectionMeta}>{isSending ? "Sending command" : "Ready"}</Text>
        </View>

        <View style={styles.controlGrid}>
          <Pressable
            style={({ pressed }) => [
              styles.controlButton,
              styles.unlockButton,
              (isSending || !isLocked) && styles.controlButtonDisabled,
              pressed && styles.controlButtonPressed,
            ]}
            disabled={isSending || !isLocked}
            onPress={() => handleCommand(false)}
          >
            {isSending && !isLocked ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <View style={styles.controlIconUnlocked}>
                <View style={styles.controlIconShackle} />
              </View>
            )}
            <Text style={styles.controlButtonLabel}>Unlock</Text>
          </Pressable>

          <Pressable
            style={({ pressed }) => [
              styles.controlButton,
              styles.lockButton,
              (isSending || isLocked) && styles.controlButtonDisabled,
              pressed && styles.controlButtonPressed,
            ]}
            disabled={isSending || isLocked}
            onPress={() => handleCommand(true)}
          >
            {isSending && isLocked ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <View style={styles.controlIconLocked}>
                <View style={styles.controlIconShackleLocked} />
                <View style={styles.controlIconKeyhole} />
              </View>
            )}
            <Text style={styles.controlButtonLabel}>Lock</Text>
          </Pressable>
        </View>

        <View style={styles.activityCard}>
          <View style={styles.activityHeader}>
            <Text style={styles.activityTitle}>Device status</Text>
            <View style={[styles.liveIndicator, mqttConnected && styles.liveIndicatorConnected]}>
              <Text style={styles.liveIndicatorText}>{mqttConnected ? "LIVE" : "OFFLINE"}</Text>
            </View>
          </View>
          <View style={styles.activityRow}>
            <Text style={styles.activityLabel}>Connection</Text>
            <Text style={styles.activityValue}>{connectionText}</Text>
          </View>
          <View style={styles.activityDivider} />
          <View style={styles.activityRow}>
            <Text style={styles.activityLabel}>Door state</Text>
            <Text style={[styles.activityValue, isLocked ? styles.activityValueSecure : styles.activityValueOpen]}>
              {isLocked ? "Locked" : "Unlocked"}
            </Text>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F4F7FB" },
  scrollContent: { paddingHorizontal: 20, paddingTop: 10, maxWidth: 760, width: "100%", alignSelf: "center" },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 11 },
  brandMark: {
    width: 43,
    height: 43,
    borderRadius: 13,
    backgroundColor: "#0F172A",
    alignItems: "center",
    justifyContent: "center",
  },
  brandMarkKey: { width: 19, height: 19, borderRadius: 10, borderWidth: 3, borderColor: "#FFFFFF" },
  brandMarkKeyLocked: { borderWidth: 3 },
  appName: { fontSize: 19, lineHeight: 22, fontWeight: "800", color: "#0F172A", letterSpacing: -0.3 },
  deviceName: { fontSize: 12, color: "#64748B", marginTop: 2 },
  connectionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E2E8F0",
  },
  connectionPillLive: { borderColor: "#BBF7D0", backgroundColor: "#F0FDF4" },
  connectionDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: "#94A3B8" },
  connectionDotLive: { backgroundColor: "#22C55E" },
  connectionText: { fontSize: 12, fontWeight: "700", color: "#475569" },
  heroCard: {
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    shadowColor: "#0F172A",
    shadowOpacity: 0.12,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 5,
  },
  heroLocked: { backgroundColor: "#12213D", borderColor: "#1E345B" },
  heroUnlocked: { backgroundColor: "#12372A", borderColor: "#1D5A43" },
  heroTopRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" },
  heroEyebrow: { color: "#93A4C0", fontSize: 10, fontWeight: "800", letterSpacing: 1.5 },
  heroTitle: { color: "#FFFFFF", fontSize: 25, fontWeight: "800", letterSpacing: -0.6, marginTop: 5 },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 14,
    paddingHorizontal: 9,
    height: 28,
  },
  statusBadgeLocked: { backgroundColor: "rgba(96, 165, 250, 0.16)" },
  statusBadgeUnlocked: { backgroundColor: "rgba(74, 222, 128, 0.16)" },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusDotLocked: { backgroundColor: "#60A5FA" },
  statusDotUnlocked: { backgroundColor: "#4ADE80" },
  statusBadgeText: { fontSize: 11, fontWeight: "800" },
  statusTextLocked: { color: "#BFDBFE" },
  statusTextUnlocked: { color: "#BBF7D0" },
  heroLockVisual: { height: 145, alignItems: "center", justifyContent: "center" },
  lockRing: {
    width: 112,
    height: 112,
    borderRadius: 56,
    alignItems: "center",
    justifyContent: "center",
  },
  lockRingLocked: { backgroundColor: "rgba(96, 165, 250, 0.10)", borderWidth: 1, borderColor: "rgba(147, 197, 253, 0.20)" },
  lockRingUnlocked: { backgroundColor: "rgba(74, 222, 128, 0.10)", borderWidth: 1, borderColor: "rgba(134, 239, 172, 0.20)" },
  lockBody: { width: 62, height: 68, alignItems: "center", justifyContent: "flex-end" },
  lockShackle: {
    position: "absolute",
    top: 2,
    width: 43,
    height: 38,
    borderRadius: 22,
    borderWidth: 8,
  },
  shackleLocked: { borderColor: "#BFDBFE", borderBottomColor: "transparent" },
  shackleUnlocked: { borderColor: "#BBF7D0", borderBottomColor: "transparent", right: -5, transform: [{ rotate: "-12deg" }] },
  lockCore: {
    width: 58,
    height: 48,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  lockCoreLocked: { backgroundColor: "#60A5FA" },
  lockCoreUnlocked: { backgroundColor: "#4ADE80" },
  lockKeyHole: { width: 9, height: 9, borderRadius: 5, backgroundColor: "#12213D" },
  heroFooter: {
    height: 54,
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: "rgba(255,255,255,0.10)",
  },
  heroFooterLabel: { color: "#93A4C0", fontSize: 10, fontWeight: "700", marginBottom: 4 },
  heroFooterValue: { color: "#FFFFFF", fontSize: 13, fontWeight: "800", maxWidth: 170 },
  heroFooterDivider: { width: 1, height: 34, backgroundColor: "rgba(255,255,255,0.10)", marginHorizontal: 16 },
  heroFooterRight: { flex: 1 },
  warningBox: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#FFFBEB",
    borderWidth: 1,
    borderColor: "#FDE68A",
    borderRadius: 16,
    padding: 13,
    marginBottom: 16,
  },
  warningIcon: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#F59E0B", alignItems: "center", justifyContent: "center" },
  warningIconText: { color: "#FFFFFF", fontWeight: "900", fontSize: 18 },
  warningTextWrap: { flex: 1, marginLeft: 12 },
  warningTitle: { color: "#92400E", fontSize: 13, fontWeight: "800" },
  warningText: { color: "#A16207", fontSize: 12, marginTop: 2 },
  sectionHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 10 },
  sectionTitle: { color: "#0F172A", fontSize: 16, fontWeight: "800" },
  sectionMeta: { color: "#94A3B8", fontSize: 12, fontWeight: "700" },
  controlGrid: { flexDirection: "row", gap: 12, marginBottom: 16 },
  controlButton: {
    flex: 1,
    height: 82,
    borderRadius: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  unlockButton: { backgroundColor: "#16A34A" },
  lockButton: { backgroundColor: "#2563EB" },
  controlButtonDisabled: { opacity: 0.38 },
  controlButtonPressed: { opacity: 0.82, transform: [{ scale: 0.985 }] },
  controlButtonLabel: { color: "#FFFFFF", fontSize: 16, fontWeight: "800" },
  controlIconUnlocked: { width: 25, height: 22, borderRadius: 5, borderWidth: 2.5, borderColor: "#FFFFFF", marginTop: 6 },
  controlIconShackle: { position: "absolute", width: 17, height: 18, borderRadius: 9, borderWidth: 2.5, borderColor: "#FFFFFF", borderBottomColor: "transparent", top: -14, left: 2 },
  controlIconLocked: { width: 25, height: 22, borderRadius: 5, borderWidth: 2.5, borderColor: "#FFFFFF", alignItems: "center", justifyContent: "center", marginTop: 6 },
  controlIconShackleLocked: { position: "absolute", width: 17, height: 17, borderRadius: 9, borderWidth: 2.5, borderColor: "#FFFFFF", borderBottomColor: "transparent", top: -13 },
  controlIconKeyhole: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#FFFFFF" },
  activityCard: { backgroundColor: "#FFFFFF", borderRadius: 18, borderWidth: 1, borderColor: "#E2E8F0", padding: 16 },
  activityHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  activityTitle: { color: "#0F172A", fontSize: 14, fontWeight: "800" },
  liveIndicator: { height: 24, paddingHorizontal: 8, borderRadius: 12, backgroundColor: "#F1F5F9", justifyContent: "center" },
  liveIndicatorConnected: { backgroundColor: "#DCFCE7" },
  liveIndicatorText: { color: "#64748B", fontSize: 9, fontWeight: "900", letterSpacing: 0.7 },
  activityRow: { height: 34, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  activityLabel: { color: "#64748B", fontSize: 12 },
  activityValue: { color: "#334155", fontSize: 12, fontWeight: "800" },
  activityValueSecure: { color: "#2563EB" },
  activityValueOpen: { color: "#16A34A" },
  activityDivider: { height: 1, backgroundColor: "#F1F5F9" },
});