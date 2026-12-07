import { connect, type MqttClient } from "mqtt";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const DEVICE_ID = "esp32-door-01";
const CMD_TOPIC = `doorlock/${DEVICE_ID}/cmd`;
const STATUS_TOPIC = `doorlock/${DEVICE_ID}/status`;
const EVENTS_TOPIC = `doorlock/${DEVICE_ID}/events`;
const ONLINE_TOPIC = `doorlock/${DEVICE_ID}/online`; // "true"/"false", kept by the broker (firmware v3.4+)

// EMQX Cloud Serverless broker (MQTT over secure WebSockets, port 8084)
const BROKER_WSS_URL = "wss://j92f7491.ala.asia-southeast1.emqxsl.com:8084/mqtt";
const MQTT_USERNAME = "door-app";
const MQTT_PASSWORD = "Test123123!";

const LOGO = require("@/assets/images/smart-door-logo.png");

// Palette: painted front-door green, brass hardware, plaster wall
const C = {
  door: "#1F3D33",
  doorDeep: "#17302A",
  brass: "#8C6420",
  brassBright: "#B8862B",
  plaster: "#EDEFEA",
  line: "#D9DED7",
  ink: "#17221E",
  muted: "#5F6B66",
  faint: "#8E9893",
  danger: "#B3261E",
  dangerBg: "#FBEDEB",
  dangerLine: "#F0C7C2",
  white: "#FFFFFF",
};

type ConnState = "connecting" | "online" | "offline";
type EventKind = "doorbell" | "knock" | "tamper" | "lockdown" | "release" | "denied" | "relock" | "info";
type Action = "LOCK" | "UNLOCK" | "RESET";

type DoorEvent = {
  id: string;
  kind: EventKind;
  title: string;
  time: string;
};

const KIND_ICON: Record<EventKind, string> = {
  doorbell: "🔔",
  knock: "🚪",
  tamper: "⚠️",
  lockdown: "🚨",
  release: "✅",
  denied: "⛔",
  relock: "🔒",
  info: "ℹ️",
};

const KIND_COLOR: Record<EventKind, string> = {
  doorbell: "#1E4FA8",
  knock: "#1E4FA8",
  tamper: "#9A5B00",
  lockdown: C.danger,
  release: "#2E7D4F",
  denied: "#6B3FA0",
  relock: C.door,
  info: C.muted,
};

// Turns an ESP32 event message into something readable for the alert history
const describeEvent = (event: string, detail?: string): Omit<DoorEvent, "id" | "time"> => {
  switch (event) {
    case "doorbell":
      return { kind: "doorbell", title: "Someone rang the doorbell" };
    case "knock":
      return { kind: "knock", title: "Someone knocked on the door" };
    case "tamper":
      return { kind: "tamper", title: "Door shaken! Locked for 60 s" };
    case "tamper_lock_off":
      if (detail === "panic_button") return { kind: "release", title: "Security lockout cleared at the door" };
      if (detail === "app_reset") return { kind: "release", title: "Security lockout reset from the app" };
      return { kind: "release", title: "Security lockout ended after 60 s" };
    case "lockdown_on":
      return { kind: "lockdown", title: "Lockdown turned on at the door" };
    case "lockdown_off":
      return { kind: "release", title: "Lockdown turned off" };
    case "unlock_denied":
      return detail === "tamper"
        ? { kind: "denied", title: "Unlock blocked by the security lockout" }
        : { kind: "denied", title: "Unlock blocked by lockdown" };
    case "auto_relock":
      return { kind: "relock", title: "Locked itself after 10 s" };
    default:
      return { kind: "info", title: event };
  }
};

const MAX_EVENTS = 100;
const GROUP_MIN = 3; // this many identical alerts in a row are bundled into one row

type EventGroup = { key: string; items: DoorEvent[] };

// Bundles back-to-back identical alerts (newest first) so the history stays short
const groupEvents = (list: DoorEvent[]): EventGroup[] => {
  const groups: EventGroup[] = [];
  for (const item of list) {
    const last = groups[groups.length - 1];
    if (last && last.items[0].title === item.title) last.items.push(item);
    else groups.push({ key: item.id, items: [item] });
  }
  // Runs shorter than GROUP_MIN go back to single rows; bundles keep the oldest id
  // as their key so an open bundle stays open when new alerts join it
  return groups.flatMap((g) =>
    g.items.length >= GROUP_MIN
      ? [{ key: g.items[g.items.length - 1].id, items: g.items }]
      : g.items.map((i) => ({ key: i.id, items: [i] }))
  );
};

const clockTime = () =>
  new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const formatCountdown = (ms: number) => {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const ACTION_DONE: Record<Action, string> = {
  LOCK: "Locked from the app",
  UNLOCK: "Unlocked from the app",
  RESET: "Security lockout reset from the app",
};

export default function App() {
  const [conn, setConn] = useState<ConnState>("connecting");
  const [doorOnline, setDoorOnline] = useState<boolean | null>(null); // null = not known yet
  const [isLocked, setIsLocked] = useState(true);
  const [servoAngle, setServoAngle] = useState(0);
  const [lastUpdate, setLastUpdate] = useState<{ text: string; time: string | null }>({
    text: "Waiting for the door to report in",
    time: null,
  });
  const [alert, setAlert] = useState<{ kind: EventKind; title: string; time: string } | null>(null);
  const [pending, setPendingState] = useState<Action | null>(null);
  const [lockdown, setLockdown] = useState(false);
  const [tamperLockUntil, setTamperLockUntil] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [events, setEvents] = useState<DoorEvent[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const insets = useSafeAreaInsets();

  const mqttClientRef = useRef<MqttClient | null>(null);
  const timeoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<Action | null>(null); // same as `pending`, readable inside MQTT handlers
  const lastStateRef = useRef<{ locked: boolean; lockdown: boolean; tamper: boolean } | null>(null);

  const online = conn === "online";
  const canControl = online && doorOnline !== false;
  const isSending = pending !== null;
  const lockoutLeft = tamperLockUntil !== null ? tamperLockUntil - now : 0;
  const tamperLock = tamperLockUntil !== null && lockoutLeft > 0;
  const unlockBlocked = lockdown || tamperLock;

  const note = (text: string) => setLastUpdate({ text, time: clockTime() });

  const setPending = (action: Action | null) => {
    pendingRef.current = action;
    setPendingState(action);
  };

  const clearCommandTimer = () => {
    if (timeoutTimerRef.current) clearTimeout(timeoutTimerRef.current);
    timeoutTimerRef.current = null;
  };

  // Called from the MQTT handler; useEffectEvent always sees the latest state
  const addEvent = useEffectEvent((event: string, detail?: string) => {
    const info = describeEvent(event, detail);
    const time = clockTime();
    setEvents((prev) => [{ ...info, id: `${Date.now()}-${Math.random()}`, time }, ...prev].slice(0, MAX_EVENTS));
    setLastUpdate({ text: info.title, time });
    // Visitors and tampering also show the alert card; it stays until you tap it
    if (info.kind === "doorbell" || info.kind === "knock" || info.kind === "tamper") {
      setAlert({ kind: info.kind, title: info.title, time });
    }
    if (info.kind === "denied") {
      clearCommandTimer();
      setPending(null);
    }
  });

  const requestStatus = useEffectEvent(() => {
    mqttClientRef.current?.publish(CMD_TOPIC, JSON.stringify({ action: "STATUS" }), { qos: 1 });
  });

  // Ticks the lockout countdown; at 0:00 it asks the door to confirm the lockout ended
  useEffect(() => {
    if (tamperLockUntil === null) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= tamperLockUntil) {
        clearInterval(timer);
        requestStatus();
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [tamperLockUntil]);

  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    if (MQTT_PASSWORD.includes("PASTE_")) {
      setConn("offline");
      setLastUpdate({ text: "Add the broker password in src/app/index.tsx to connect", time: null });
      return;
    }

    setConn("connecting");
    const client = connect(BROKER_WSS_URL, {
      username: MQTT_USERNAME,
      password: MQTT_PASSWORD,
      clean: true,
      reconnectPeriod: 3000,
      connectTimeout: 10000,
    });
    mqttClientRef.current = client;

    // Ignore events from an old client after a reload/remount
    const current = () => mqttClientRef.current === client;

    client.on("connect", () => {
      if (!current()) return;
      setConn("online");
      client.subscribe([STATUS_TOPIC, EVENTS_TOPIC, ONLINE_TOPIC], { qos: 1 });
      // Ask the ESP32 for its current state (it also keeps a retained status)
      client.publish(CMD_TOPIC, JSON.stringify({ action: "STATUS" }), { qos: 1 });
    });

    client.on("reconnect", () => current() && setConn("connecting"));

    // Show the real reason when the broker refuses or drops the connection
    client.on("error", (err) => {
      if (!current()) return;
      setConn("offline");
      setLastUpdate({ text: `Connection problem: ${err.message}`, time: clockTime() });
    });

    client.on("close", () => current() && setConn((c) => (c === "online" ? "offline" : c)));

    client.on("offline", () => {
      if (!current()) return;
      setConn("offline");
      clearCommandTimer();
      setPending(null);
    });

    client.on("message", (topic, payload) => {
      if (!current()) return;
      if (topic === ONLINE_TOPIC) {
        setDoorOnline(payload.toString() === "true");
        return;
      }
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(payload.toString());
      } catch {
        return; // ignore non-JSON payloads
      }

      if (topic === EVENTS_TOPIC) {
        if (typeof data.event === "string") {
          addEvent(data.event, typeof data.detail === "string" ? data.detail : undefined);
        }
        if (typeof data.lockdown === "boolean") setLockdown(data.lockdown);
        return;
      }
      if (topic !== STATUS_TOPIC) return;

      const locked = Boolean(data.locked);
      const isLockdown = Boolean(data.lockdown);
      const seconds = typeof data.tamperLockSeconds === "number" ? data.tamperLockSeconds : 0;
      const tamper = Boolean(data.tamperLock) && seconds > 0;

      setIsLocked(locked);
      setServoAngle(typeof data.angle === "number" ? data.angle : locked ? 0 : 90);
      setLockdown(isLockdown);
      setTamperLockUntil(tamper ? Date.now() + seconds * 1000 : null);
      setNow(Date.now());

      // "Last update" only changes when something actually changed
      const prev = lastStateRef.current;
      const changed = !prev || prev.locked !== locked || prev.lockdown !== isLockdown || prev.tamper !== tamper;
      lastStateRef.current = { locked, lockdown: isLockdown, tamper };

      // A command only counts as done when the door reports the state we asked for
      const sent = pendingRef.current;
      const done =
        (sent === "LOCK" && locked) || (sent === "UNLOCK" && !locked) || (sent === "RESET" && !tamper);
      if (sent && done) {
        clearCommandTimer();
        setPending(null);
        note(ACTION_DONE[sent]);
      } else if (changed) {
        if (data.source === "BUTTON") note(locked ? "Locked with the button at the door" : "Unlocked with the button at the door");
        else if (!prev) note(locked ? "Door reported: locked" : "Door reported: unlocked");
        else note(locked ? "Door locked" : "Door unlocked");
      }
    });

    return () => {
      clearCommandTimer();
      mqttClientRef.current = null;
      client.removeAllListeners();
      client.end(true);
    };
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const sendAction = (action: Action) => {
    const client = mqttClientRef.current;
    if (!client || !canControl) {
      note(online ? "The door is offline. Check the ESP32's power and WiFi." : "Not connected yet. Wait for Online, then try again.");
      return;
    }
    clearCommandTimer();
    setPending(action);
    client.publish(CMD_TOPIC, JSON.stringify({ action }), { qos: 1 });

    timeoutTimerRef.current = setTimeout(() => {
      setPending(null);
      note("The door didn't answer. Check that the ESP32 is powered and online.");
    }, 6000);
  };

  const statusLine = tamperLock
    ? `Security lockout, ${formatCountdown(lockoutLeft)} left`
    : lockdown
      ? "Lockdown is on"
      : isLocked
        ? `Bolt closed, servo at ${servoAngle}°`
        : `Bolt open, servo at ${servoAngle}°. Locks itself after 10 s.`;

  const connLabel =
    conn === "connecting" ? "Connecting" : conn === "offline" ? "Offline" : doorOnline === false ? "Door offline" : "Online";
  const chipOk = online && doorOnline !== false;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 104 }]}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.brand}>
            <Image source={LOGO} style={styles.logo} accessibilityLabel="Smart Door logo" />
            <View>
              <Text style={styles.appName}>Smart Door</Text>
              <Text style={styles.subtitle}>Front door</Text>
            </View>
          </View>
          <View style={[styles.connChip, chipOk && styles.connChipOnline, online && !chipOk && styles.connChipWarn]}>
            {conn === "connecting" ? (
              <ActivityIndicator size="small" color={C.muted} />
            ) : (
              <View style={[styles.connMark, chipOk && styles.connMarkOnline, online && !chipOk && styles.connMarkWarn]} />
            )}
            <Text style={[styles.connText, chipOk && styles.connTextOnline, online && !chipOk && styles.connTextWarn]}>
              {connLabel}
            </Text>
          </View>
        </View>

        {/* Door status panel */}
        <View style={[styles.panel, isLocked ? styles.panelLocked : styles.panelOpen]}>
          <View style={styles.panelTop}>
            <Text style={styles.panelIcon}>{isLocked ? "🔒" : "🔓"}</Text>
            <View style={styles.panelText}>
              <Text style={styles.panelTitle}>{isLocked ? "Locked" : "Unlocked"}</Text>
              <Text style={styles.panelLine}>{statusLine}</Text>
            </View>
          </View>
          <View style={styles.panelUpdate}>
            <Text style={styles.panelUpdateLabel}>Last update</Text>
            <Text style={styles.panelUpdateText}>{lastUpdate.text}</Text>
            {lastUpdate.time ? <Text style={styles.panelUpdateTime}>{lastUpdate.time}</Text> : null}
          </View>
        </View>

        {/* Security lockout after the door was shaken */}
        {tamperLock ? (
          <View style={[styles.banner, styles.bannerDanger]}>
            <View style={styles.bannerBody}>
              <Text style={styles.bannerIcon}>⚠️</Text>
              <View style={styles.flex}>
                <Text style={styles.bannerTitle}>Door shaken! Security lockout</Text>
                <Text style={styles.bannerText}>
                  Unlocking is blocked for{" "}
                  <Text style={styles.countdown}>{formatCountdown(lockoutLeft)}</Text>. Press the panic button at the
                  door, or reset it here.
                </Text>
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              style={({ pressed }) => [styles.resetButton, pressed && styles.pressed, isSending && styles.disabled]}
              disabled={isSending}
              onPress={() => sendAction("RESET")}
            >
              <Text style={styles.resetText}>Reset lockout</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Lockdown */}
        {lockdown ? (
          <View style={[styles.banner, styles.bannerDanger]}>
            <View style={styles.bannerBody}>
              <Text style={styles.bannerIcon}>🚨</Text>
              <View style={styles.flex}>
                <Text style={styles.bannerTitle}>Lockdown is on</Text>
                <Text style={styles.bannerText}>
                  Unlocking from the app is turned off. Press the lockdown button at the door to end it.
                </Text>
              </View>
            </View>
          </View>
        ) : null}

        {/* Latest knock or tamper alert */}
        {/* (a tamper alert is already shown by the lockout banner while it runs) */}
        {alert && !(alert.kind === "tamper" && tamperLock) ? (
          <Pressable
            accessibilityRole="button"
            accessibilityHint="Dismisses this alert"
            style={[styles.alertCard, { borderLeftColor: KIND_COLOR[alert.kind] }]}
            onPress={() => setAlert(null)}
          >
            <Text style={styles.alertIcon}>{KIND_ICON[alert.kind]}</Text>
            <View style={styles.flex}>
              <Text style={[styles.alertTitle, { color: KIND_COLOR[alert.kind] }]}>{alert.title}</Text>
              <View style={styles.alertMetaRow}>
                <Text style={styles.alertMeta}>{alert.time}</Text>
                <Text style={styles.alertMeta}>Tap to dismiss</Text>
              </View>
            </View>
          </Pressable>
        ) : null}

        {/* Controls */}
        <View style={styles.controls}>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.controlButton,
              styles.unlockButton,
              (isSending || !isLocked || unlockBlocked || !canControl) && styles.disabled,
              pressed && styles.pressed,
            ]}
            disabled={isSending || !isLocked || unlockBlocked || !canControl}
            onPress={() => sendAction("UNLOCK")}
          >
            {pending === "UNLOCK" ? (
              <ActivityIndicator color={C.white} />
            ) : (
              <Text style={styles.controlIcon}>🔓</Text>
            )}
            <Text style={styles.controlLabel}>{unlockBlocked ? "Unlock blocked" : "Unlock"}</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.controlButton,
              styles.lockButton,
              (isSending || isLocked || !canControl) && styles.disabled,
              pressed && styles.pressed,
            ]}
            disabled={isSending || isLocked || !canControl}
            onPress={() => sendAction("LOCK")}
          >
            {pending === "LOCK" ? (
              <ActivityIndicator color={C.white} />
            ) : (
              <Text style={styles.controlIcon}>🔒</Text>
            )}
            <Text style={styles.controlLabel}>Lock</Text>
          </Pressable>
        </View>

        {/* Device details */}
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Device</Text>
          <DetailRow label="Connection" value={connLabel} tone={chipOk ? "good" : online ? "danger" : "muted"} />
          <DetailRow label="Door" value={isLocked ? "Locked" : "Unlocked"} tone={isLocked ? "strong" : "brass"} />
          <DetailRow label="Lockdown" value={lockdown ? "On" : "Off"} tone={lockdown ? "danger" : "muted"} />
          <DetailRow
            label="Security lockout"
            value={tamperLock ? formatCountdown(lockoutLeft) : "Off"}
            tone={tamperLock ? "danger" : "muted"}
            numeric
          />
          <DetailRow label="Device ID" value={DEVICE_ID} tone="muted" />
        </View>

        {/* Alert history */}
        <View style={[styles.card, styles.historyCard]}>
          <View style={styles.cardHeader}>
            <Text style={styles.cardTitle}>Alert history</Text>
            {events.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                hitSlop={8}
                onPress={() => {
                  setEvents([]);
                  setExpanded({});
                }}
              >
                <Text style={styles.link}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
          {events.length === 0 ? (
            <Text style={styles.empty}>
              Nothing yet. Doorbell rings, knocks, shaking, lockdown changes and auto-locks will show up here.
            </Text>
          ) : (
            groupEvents(events).map((group, index) => {
              const latest = group.items[0];
              const isGroup = group.items.length >= GROUP_MIN;
              const isOpen = isGroup && Boolean(expanded[group.key]);
              return (
                <View key={group.key} style={index > 0 && styles.rowBorder}>
                  <Pressable
                    accessibilityRole={isGroup ? "button" : undefined}
                    disabled={!isGroup}
                    onPress={() => setExpanded((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
                    style={styles.historyRow}
                  >
                    <Text style={styles.historyIcon}>{KIND_ICON[latest.kind]}</Text>
                    <Text style={styles.historyTitle}>
                      {latest.title}
                      {isGroup ? <Text style={styles.historyCount}>{` (${group.items.length})`}</Text> : null}
                    </Text>
                    <Text style={styles.historyTime}>{latest.time}</Text>
                    {isGroup ? <Text style={styles.chevron}>{isOpen ? "⌄" : "›"}</Text> : null}
                  </Pressable>
                  {isOpen ? (
                    <View style={styles.bundle}>
                      {group.items.map((item, n) => (
                        <View key={item.id} style={styles.bundleRow}>
                          <Text style={styles.bundleText}>{`#${group.items.length - n}`}</Text>
                          <Text style={styles.bundleText}>{item.time}</Text>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </View>
  );
}

type Tone = "good" | "strong" | "brass" | "danger" | "muted";
const TONE_COLOR: Record<Tone, string> = {
  good: "#2E7D4F",
  strong: C.ink,
  brass: C.brass,
  danger: C.danger,
  muted: C.faint,
};

function DetailRow({ label, value, tone, numeric }: { label: string; value: string; tone: Tone; numeric?: boolean }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, numeric && styles.numeric, { color: TONE_COLOR[tone] }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: C.plaster },
  scrollContent: { paddingHorizontal: 18, paddingTop: 14, maxWidth: 680, width: "100%", alignSelf: "center" },
  flex: { flex: 1 },

  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 18 },
  brand: { flexDirection: "row", alignItems: "center", gap: 12 },
  logo: { width: 44, height: 44, borderRadius: 10 },
  appName: { fontSize: 21, fontWeight: "800", color: C.ink, letterSpacing: -0.3 },
  subtitle: { fontSize: 13, color: C.muted, marginTop: 1 },
  connChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: C.line,
    backgroundColor: C.white,
  },
  connChipOnline: { borderColor: "#B9D8C4", backgroundColor: "#EEF6F0" },
  connMark: { width: 8, height: 8, borderRadius: 2, backgroundColor: C.faint },
  connMarkOnline: { backgroundColor: "#2E7D4F" },
  connText: { fontSize: 13, fontWeight: "700", color: C.muted },
  connTextOnline: { color: "#2E7D4F" },
  connChipWarn: { borderColor: C.dangerLine, backgroundColor: C.dangerBg },
  connMarkWarn: { backgroundColor: C.danger },
  connTextWarn: { color: C.danger },

  panel: { borderRadius: 18, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 16, marginBottom: 14 },
  panelLocked: { backgroundColor: C.door },
  panelOpen: { backgroundColor: C.brass },
  panelTop: { flexDirection: "row", alignItems: "center", gap: 14 },
  panelIcon: { fontSize: 46, lineHeight: 56 },
  panelText: { flex: 1 },
  panelTitle: { color: C.white, fontSize: 34, fontWeight: "800", letterSpacing: -0.8 },
  panelLine: { color: "rgba(255,255,255,0.82)", fontSize: 14, marginTop: 2, lineHeight: 19 },
  panelUpdate: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(255,255,255,0.28)",
  },
  panelUpdateLabel: { color: "rgba(255,255,255,0.65)", fontSize: 12, fontWeight: "600" },
  panelUpdateText: { color: C.white, fontSize: 15, fontWeight: "700", marginTop: 3, lineHeight: 20 },
  panelUpdateTime: { color: "rgba(255,255,255,0.65)", fontSize: 12, marginTop: 2, fontVariant: ["tabular-nums"] },

  banner: { borderRadius: 12, padding: 14, marginBottom: 12, borderWidth: 1, borderLeftWidth: 5 },
  bannerDanger: { backgroundColor: C.dangerBg, borderColor: C.dangerLine, borderLeftColor: C.danger },
  bannerBody: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  bannerIcon: { fontSize: 24, lineHeight: 28 },
  bannerTitle: { color: "#8A1C15", fontSize: 15, fontWeight: "800" },
  bannerText: { color: "#9E2A22", fontSize: 13, marginTop: 3, lineHeight: 18 },
  countdown: { fontWeight: "800", fontVariant: ["tabular-nums"] },
  resetButton: {
    marginTop: 12,
    marginLeft: 36,
    alignSelf: "flex-start",
    backgroundColor: C.danger,
    borderRadius: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  resetText: { color: C.white, fontSize: 14, fontWeight: "800" },

  alertCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    backgroundColor: C.white,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.line,
    borderLeftWidth: 5,
    paddingVertical: 12,
    paddingHorizontal: 14,
    marginBottom: 12,
  },
  alertIcon: { fontSize: 24, lineHeight: 30 },
  alertTitle: { fontSize: 15, fontWeight: "800" },
  alertMetaRow: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
  alertMeta: { color: C.faint, fontSize: 12, fontVariant: ["tabular-nums"] },

  controls: { flexDirection: "row", gap: 10, marginBottom: 14 },
  controlButton: {
    flex: 1,
    height: 60,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  unlockButton: { backgroundColor: C.brass },
  lockButton: { backgroundColor: C.door },
  disabled: { opacity: 0.4 },
  pressed: { opacity: 0.85 },
  controlIcon: { fontSize: 18 },
  controlLabel: { color: C.white, fontSize: 16, fontWeight: "800" },

  card: { backgroundColor: C.white, borderRadius: 12, borderWidth: 1, borderColor: C.line, paddingHorizontal: 16, paddingVertical: 12 },
  historyCard: { marginTop: 14 },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  cardTitle: { color: C.ink, fontSize: 15, fontWeight: "800", marginBottom: 6 },
  link: { color: C.door, fontSize: 13, fontWeight: "700", textDecorationLine: "underline", marginBottom: 6 },

  detailRow: {
    minHeight: 38,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: C.line,
  },
  detailLabel: { color: C.muted, fontSize: 14 },
  detailValue: { fontSize: 14, fontWeight: "700" },
  numeric: { fontVariant: ["tabular-nums"] },

  empty: { color: C.faint, fontSize: 13, lineHeight: 19, paddingVertical: 4 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  historyRow: { minHeight: 46, flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8 },
  historyIcon: { fontSize: 18, width: 24, textAlign: "center" },
  historyTitle: { flex: 1, color: C.ink, fontSize: 14, fontWeight: "600", lineHeight: 19 },
  historyCount: { color: C.muted, fontWeight: "800" },
  historyTime: { color: C.faint, fontSize: 12, fontVariant: ["tabular-nums"] },
  chevron: { color: C.muted, fontSize: 20, width: 16, textAlign: "center" },
  bundle: { marginLeft: 34, marginBottom: 10, paddingLeft: 12, borderLeftWidth: 2, borderLeftColor: C.line },
  bundleRow: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 3 },
  bundleText: { color: C.muted, fontSize: 12, fontVariant: ["tabular-nums"] },
});
