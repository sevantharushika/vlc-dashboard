import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import mqtt from "mqtt";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Lightbulb,
  Radio,
  Zap,
  Wifi,
  ShieldCheck,
  ShieldAlert,
  Binary,
} from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import "./App.css";

// ======================================================
// TYPES
// ======================================================

type ValidationStatus = "VALID" | "INVALID" | "NOT PROVIDED";
type CrcStatus = "PASSED" | "ERROR" | "NOT PROVIDED";
type PacketStatus = "ACCEPTED" | "REJECTED" | "UNKNOWN";

type CommunicationStatus =
  | "RECEIVED"
  | "CORRECTED"
  | "REJECTED"
  | "PARSE ERROR";

interface HammingStats {
  totalCodewords: number | null;
  correctedCodewords: number | null;
  uncorrectableCodewords: number | null;
}

interface Telemetry {
  deviceId: string;
  messageType: string;

  decodedMessage: string;
  receivedData: string | null;
  recoveredMessage: string | null;

  packetCount: number | null;
  receivedAt: Date;

  receivedFrame: string | null;
  receivedCrc: string | null;
  calculatedCrc: string | null;

  frameValidation: ValidationStatus;
  crcStatus: CrcStatus;
  validationError: string | null;

  hamming: HammingStats;
  packetStatus: PacketStatus;
}

interface ChartPoint {
  time: string;
  validFrames: number;
  invalidFrames: number;
}

interface CommunicationLog {
  id: string;
  time: string;
  device: string;
  event: string;
  status: CommunicationStatus;
}

// ======================================================
// CONFIGURATION
// ======================================================

const TELEMETRY_TOPIC =
  "factory/lighting/node01/telemetry";

//const MQTT_URL = "ws://10.38.22.147:9001";
//const MQTT_URL = "ws://192.168.8.187:9001";
const MQTT_URL = "ws://10.70.217.147:9001";

// ======================================================
// HELPER FUNCTIONS
// ======================================================

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : null;
}

// Preserve whitespace and show non-printable bytes as readable escapes.
function rawMessageString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function displayReceivedData(value: string | null | undefined): string {
  if (value == null) return "Not provided by receiver";
  if (value.length === 0) return "(empty message)";
  return value.replace(/[\x00-\x1F\x7F-\x9F]/g, (char) =>
    "\\x" + char.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")
  );
}

function nonNegativeNumber(value: unknown): number | null {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
  )
    ? value
    : null;
}

function payloadToText(payload: unknown): string | null {
  if (typeof payload === "string") return payload;

  if (payload instanceof ArrayBuffer) {
    return new TextDecoder().decode(payload);
  }

  if (payload instanceof Uint8Array) {
    return new TextDecoder().decode(payload);
  }

  return null;
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString();
}

function StatCard({
  label,
  value,
  note,
  icon,
}: {
  label: string;
  value: string | number;
  note: string;
  icon: ReactNode;
}) {
  return (
    <article className="stat-card">
      <div className="stat-top">
        <span>{label}</span>
        {icon}
      </div>

      <div className="stat-value">{value}</div>

      <p className="stat-note">{note}</p>
    </article>
  );
}

function NodeMetrics({
  leftLabel,
  leftValue,
  rightLabel,
  rightValue,
}: {
  leftLabel: string;
  leftValue: string | number;
  rightLabel: string;
  rightValue: string | number;
}) {
  return (
    <div className="node-metrics">
      <div>
        <span>{leftLabel}</span>
        <strong>{leftValue}</strong>
      </div>

      <div>
        <span>{rightLabel}</span>
        <strong>{rightValue}</strong>
      </div>
    </div>
  );
}

// ======================================================
// MQTT JSON PARSER
// ======================================================

function parseTelemetry(
  value: unknown,
  receivedAt: Date
): Telemetry {
  if (!isRecord(value)) {
    throw new Error("MQTT payload must be a JSON object");
  }

  const deviceId = nonEmptyString(value.device_id);

  const messageType =
    nonEmptyString(value.type) ?? "legacy_telemetry";

  if (!deviceId) {
    throw new Error("Missing device_id");
  }

  if (
    ![
      "vlc_message",
      "vlc_error",
      "legacy_telemetry",
    ].includes(messageType)
  ) {
    throw new Error(
      `Unsupported MQTT message type: ${messageType}`
    );
  }

  // Received payload BEFORE Hamming correction (not the encoded frame).
  // The ESP32 must publish this value; it cannot be inferred from the
  // recovered message or the number of corrected codewords.
  const receivedData =
    rawMessageString(value.corrupted_received_message) ??
    rawMessageString(value.received_before_correction) ??
    rawMessageString(value.corrupted_message) ??
    rawMessageString(value.raw_received_message) ??
    rawMessageString(value.received_data) ??
    rawMessageString(value.received_message);

  const recoveredMessage =
    nonEmptyString(value.recovered_message) ??
    (messageType !== "vlc_error" ? nonEmptyString(value.message) : null);

  const decodedMessage =
    recoveredMessage ??
    nonEmptyString(value.message) ??
    (messageType === "vlc_error"
      ? "Rejected packet"
      : receivedData !== null ? "Decoded message not provided" : null);

  if (!decodedMessage) {
    throw new Error("Missing decoded message");
  }

  // CRC information

  const crcData = isRecord(value.crc)
    ? value.crc
    : {};

  const receivedCrc =
    nonEmptyString(crcData.received_crc) ??
    nonEmptyString(value.received_crc);

  const calculatedCrc =
    nonEmptyString(crcData.calculated_crc) ??
    nonEmptyString(value.calculated_crc);

  const validationError =
    nonEmptyString(value.validation_error);

 const crcMatches =
  receivedCrc !== null &&
  calculatedCrc !== null &&
  receivedCrc.toUpperCase() ===
    calculatedCrc.toUpperCase();

  let crcStatus: CrcStatus = "NOT PROVIDED";

  if (typeof crcData.valid === "boolean") {
    crcStatus = crcData.valid ? "PASSED" : "ERROR";
  } else if (typeof value.crc_error === "boolean") {
    crcStatus = value.crc_error ? "ERROR" : "PASSED";
  } else if (receivedCrc !== null && calculatedCrc !== null) {
    crcStatus = crcMatches ? "PASSED" : "ERROR";
  }

  // Frame validation is kept separate from CRC.

  let frameValidation: ValidationStatus =
    "NOT PROVIDED";

  if (typeof value.frame_valid === "boolean") {
    frameValidation = value.frame_valid
      ? "VALID"
      : "INVALID";
  } else if (validationError) {
    frameValidation = "INVALID";
  }

  // Hamming statistics

  const hammingData = isRecord(value.hamming)
    ? value.hamming
    : {};

  const hamming: HammingStats = {
    totalCodewords:
      nonNegativeNumber(hammingData.total_codewords),

    correctedCodewords:
      nonNegativeNumber(
        hammingData.corrected_codewords
      ),

    uncorrectableCodewords:
      nonNegativeNumber(
        hammingData.uncorrectable_codewords
      ),
  };

  // Packet status

  let packetStatus: PacketStatus = "UNKNOWN";

  if (typeof value.status === "string") {
    const status = value.status.toUpperCase();

    if (status === "ACCEPTED") {
      packetStatus = "ACCEPTED";
    } else if (status === "REJECTED") {
      packetStatus = "REJECTED";
    }
  } else if (
    messageType === "vlc_error" ||
    crcStatus === "ERROR" ||
    (hamming.uncorrectableCodewords ?? 0) > 0
  ) {
    packetStatus = "REJECTED";
  } else if (crcStatus === "PASSED") {
    packetStatus = "ACCEPTED";
  }

  return {
    deviceId,
    messageType,

    decodedMessage,
    receivedData,
    recoveredMessage,

    packetCount:
      nonNegativeNumber(value.packet_count),

    receivedAt,

    receivedFrame:
      nonEmptyString(value.received_frame),

    receivedCrc,
    calculatedCrc,

    frameValidation,
    crcStatus,
    validationError,

    hamming,
    packetStatus,
  };
}

// ======================================================
// MAIN APPLICATION
// ======================================================

function App() {
  const [activePage, setActivePage] =
    useState("Overview");

  const [mqttConnected, setMqttConnected] =
    useState(false);

  const [mqttError, setMqttError] =
    useState<string | null>(null);

  const [latestTelemetry, setLatestTelemetry] =
    useState<Telemetry | null>(null);

  const [messagesReceived, setMessagesReceived] =
    useState(0);

  const [correctedPackets, setCorrectedPackets] =
    useState(0);

  const [correctedCodewords, setCorrectedCodewords] =
    useState(0);

  const [uncorrectableCodewords, setUncorrectableCodewords] =
    useState(0);

  const [hasCorrectedStats, setHasCorrectedStats] =
    useState(false);

  const [hasUncorrectableStats, setHasUncorrectableStats] =
    useState(false);

  const [rejectedPackets, setRejectedPackets] =
    useState(0);

  const [telemetryHistory, setTelemetryHistory] =
    useState<ChartPoint[]>([]);

  const [communicationLogs, setCommunicationLogs] =
    useState<CommunicationLog[]>([]);

  // ====================================================
  // MQTT CONNECTION
  // ====================================================

  useEffect(() => {
    const client = mqtt.connect(MQTT_URL, {
      reconnectPeriod: 2000,
      connectTimeout: 5000,
    });

    client.on("connect", () => {
      setMqttConnected(true);
      setMqttError(null);

      client.subscribe(
        TELEMETRY_TOPIC,
        (error) => {
          if (error) {
            setMqttError(
              `Subscription failed: ${error.message}`
            );
          }
        }
      );
    });

    client.on("message", (_topic, payload) => {
      const receivedAt = new Date();
      const timeLabel = formatTime(receivedAt);
      const rawMessage = payloadToText(payload);

      try {
        if (rawMessage === null) {
          throw new Error(
            "Unsupported MQTT payload encoding"
          );
        }

        const telemetry = parseTelemetry(
          JSON.parse(rawMessage) as unknown,
          receivedAt
        );

        setMqttError(null);
        setLatestTelemetry(telemetry);

        setMessagesReceived((count) => count + 1);

        // Hamming statistics

        const corrected =
          telemetry.hamming.correctedCodewords;

        const uncorrectable =
          telemetry.hamming.uncorrectableCodewords;

        // Do not turn missing statistics into zero-valued measurements.
        if (corrected !== null) {
          setHasCorrectedStats(true);
          if (corrected > 0) {
            setCorrectedPackets((count) => count + 1);
          }
          setCorrectedCodewords((count) => count + corrected);
        }

        if (uncorrectable !== null) {
          setHasUncorrectableStats(true);
          setUncorrectableCodewords(
            (count) => count + uncorrectable
          );
        }

        if (telemetry.packetStatus === "REJECTED") {
          setRejectedPackets((count) => count + 1);
        }

        // Frame validation chart

        if (
          telemetry.frameValidation !== "NOT PROVIDED"
        ) {
          setTelemetryHistory((previous) => {
            const last =
              previous[previous.length - 1];

            const isValid =
              telemetry.frameValidation === "VALID";

            return [
              ...previous,
              {
                time: timeLabel,

                validFrames:
                  (last?.validFrames ?? 0) +
                  (isValid ? 1 : 0),

                invalidFrames:
                  (last?.invalidFrames ?? 0) +
                  (isValid ? 0 : 1),
              },
            ].slice(-20);
          });
        }

        // Communication logs

const logStatus: CommunicationStatus =
  telemetry.packetStatus === "REJECTED"
    ? "REJECTED"
    : corrected !== null && corrected > 0
      ? "CORRECTED"
      : "RECEIVED";

        const logEvent = [
          telemetry.decodedMessage,
          telemetry.packetStatus === "REJECTED"
            ? "Decoded candidate (not trusted)"
            : null,
          telemetry.validationError,
          `Hamming corrected: ${
            corrected ?? "Not provided"
          }`,
          `Uncorrectable: ${
            uncorrectable ?? "Not provided"
          }`,
          `CRC: ${telemetry.crcStatus}`,
        ].filter(Boolean).join(" · ");

        setCommunicationLogs((previous) => [
          {
            id: `${receivedAt.getTime()}-${Math.random()}`,
            time: timeLabel,
            device: telemetry.deviceId,
            event: logEvent,
            status: logStatus,
          },
          ...previous,
        ].slice(0, 30));

      } catch (error) {
        const errorMessage =
          error instanceof Error
            ? error.message
            : "Unable to parse MQTT payload";
        const logStatus: CommunicationStatus = "PARSE ERROR";

        setMqttError(errorMessage);
        setCommunicationLogs((previous) => [
          {
            id: `${receivedAt.getTime()}-${Math.random()}`,
            time: timeLabel,
            device: "unknown",
            event: errorMessage,
            status: logStatus,
          },
          ...previous,
        ].slice(0, 30));
      }
    });

    client.on("error", (error) => {
      setMqttConnected(false);
      setMqttError(error.message);
    });

    client.on("close", () => {
      setMqttConnected(false);
    });

    client.on("reconnect", () => {
      setMqttConnected(false);
    });

    return () => {
      client.end(true);
    };
  }, []);

  // ====================================================
  // NAVIGATION
  // ====================================================

  const pages = [
    "Overview",
    "Lighting Nodes",
    "Telemetry",
    "Error Correction",
    "Communication Logs",
  ];

  return (
    <div className="app-shell">

      {/* SIDEBAR */}

      <aside className="sidebar">

        <div className="brand">
          <div className="brand-icon">
            <Lightbulb size={25} />
          </div>

          <div>
            <h2>
              VLC<span>Monitor</span>
            </h2>
            <p>INDUSTRIAL NETWORK</p>
          </div>
        </div>

        <p className="nav-label">WORKSPACE</p>

        {pages.map((page) => (
          <button
            key={page}
            className={`nav-item ${
              activePage === page ? "active" : ""
            }`}
            onClick={() => setActivePage(page)}
          >
            {page === "Overview" && (
              <Activity size={18} />
            )}

            {page === "Lighting Nodes" && (
              <Lightbulb size={18} />
            )}

            {page === "Telemetry" && (
              <Zap size={18} />
            )}

            {page === "Error Correction" && (
              <ShieldCheck size={18} />
            )}

            {page === "Communication Logs" && (
              <Radio size={18} />
            )}

            {page}
          </button>
        ))}

        <div className="sidebar-bottom">

          <div className="connection-indicator">
            <span
              className={`status-dot ${
                mqttConnected
                  ? "connected"
                  : "disconnected"
              }`}
            />

            <div>
              <strong>Gateway service</strong>

              <p>
                {mqttConnected
                  ? "Live MQTT connected"
                  : "Waiting for MQTT"}
              </p>
            </div>
          </div>

          <p className="version">
            VLC Monitor · v0.2.0
          </p>

        </div>
      </aside>

      {/* MAIN CONTENT */}

      <main className="main-content">

        <header className="topbar">

          <div className="mobile-brand">
            <Lightbulb size={20} />
            <strong>VLC Monitor</strong>
          </div>

          <div className="breadcrumb">
            Workspace / {activePage}
          </div>

          <div className="topbar-right">

            <span
              className={`demo-badge ${
                mqttConnected ? "live" : "offline"
              }`}
            >
              {mqttConnected
                ? "LIVE MQTT"
                : "MQTT OFFLINE"}
            </span>

            <div className="avatar">VN</div>

          </div>
        </header>

        <section className="page-content">

          {/* PAGE HEADING */}

          <div className="page-heading">

            <div>
              <p className="eyebrow">
                INDUSTRIAL LIGHTING NETWORK
              </p>

              <h1>{activePage}</h1>

              <p className="subtitle">
                Monitor visible-light communication,
                telemetry and data integrity.
              </p>
            </div>

            <div className="gateway-status">
              <span
                className={`status-dot ${
                  mqttConnected
                    ? "connected"
                    : "disconnected"
                }`}
              />

              {mqttConnected
                ? "Gateway connected"
                : "Gateway not connected"}
            </div>

          </div>

          {mqttError && (
            <div className="mqtt-error">
              <AlertTriangle size={17} />
              {mqttError}
            </div>
          )}

          {/* =================================================
              OVERVIEW PAGE
          ================================================= */}

          {activePage === "Overview" ? (
            <>

              <div className="stats-grid">

                <StatCard
                  label="Messages received"
                  value={messagesReceived}
                  note="Messages received during this session"
                  icon={<Activity size={19} />}
                />

                <StatCard
                  label="Latest decoded message"
                  value={
                    latestTelemetry?.decodedMessage ??
                    "Waiting for data"
                  }
                  note={`Packet counter: ${
                    latestTelemetry?.packetCount ??
                    "Not provided"
                  }`}
                  icon={<Zap size={19} />}
                />

                <StatCard
                  label="Frame validation"
                  value={
                    latestTelemetry?.frameValidation ?? "—"
                  }
                  note={`CRC status: ${
                    latestTelemetry?.crcStatus ?? "—"
                  }`}
                  icon={<CheckCircle2 size={19} />}
                />

                <StatCard
                  label="MQTT gateway"
                  value={
                    mqttConnected ? "Connected" : "Offline"
                  }
                  note={
                    latestTelemetry
                      ? `Last message from ${latestTelemetry.deviceId}`
                      : "Connection status"
                  }
                  icon={<Wifi size={19} />}
                />

              </div>

              <div className="stats-grid secondary-stats">

                <StatCard
                  label="Corrected packets"
                  value={hasCorrectedStats ? correctedPackets : "—"}
                  note="Packets with reported corrected codewords"
                  icon={<ShieldCheck size={19} />}
                />

                <StatCard
                  label="Corrected codewords"
                  value={hasCorrectedStats ? correctedCodewords : "—"}
                  note="Reported successfully corrected blocks"
                  icon={<Binary size={19} />}
                />

                <StatCard
                  label="Uncorrectable codewords"
                  value={hasUncorrectableStats ? uncorrectableCodewords : "—"}
                  note="Reported uncorrectable blocks"
                  icon={<ShieldAlert size={19} />}
                />

                <StatCard
                  label="Rejected packets"
                  value={rejectedPackets}
                  note="Packets rejected during this session"
                  icon={<AlertTriangle size={19} />}
                />

              </div>

              <div className="content-grid">

                {/* FRAME VALIDATION CHART */}

                <section className="panel chart-panel">

                  <div className="panel-heading">
                    <div>
                      <h2>Frame validation history</h2>
                      <p>
                        Results explicitly reported by the receiver
                      </p>
                    </div>
                  </div>

                  {telemetryHistory.length > 0 ? (
                    <div className="chart">

                      <ResponsiveContainer
                        width="100%"
                        height="100%"
                      >
                        <AreaChart data={telemetryHistory}>

                          <defs>
                            <linearGradient
                              id="powerGradient"
                              x1="0"
                              y1="0"
                              x2="0"
                              y2="1"
                            >
                              <stop
                                offset="0%"
                                stopColor="#38bdf8"
                                stopOpacity={0.3}
                              />

                              <stop
                                offset="100%"
                                stopColor="#38bdf8"
                                stopOpacity={0}
                              />
                            </linearGradient>
                          </defs>

                          <CartesianGrid
                            stroke="#dbe4de"
                            strokeDasharray="4 4"
                            vertical={false}
                          />

                          <XAxis
                            dataKey="time"
                            stroke="#78877f"
                            tickLine={false}
                            axisLine={false}
                          />

                          <YAxis
                            stroke="#78877f"
                            tickLine={false}
                            axisLine={false}
                            width={35}
                          />

                          <Tooltip />

                          <Area
                            type="monotone"
                            dataKey="validFrames"
                            name="Valid frames"
                            stroke="#248b7b"
                            fill="url(#powerGradient)"
                            strokeWidth={2}
                          />

                          <Area
                            type="monotone"
                            dataKey="invalidFrames"
                            name="Invalid frames"
                            stroke="#c9645a"
                            fill="none"
                            strokeWidth={2}
                          />

                        </AreaChart>
                      </ResponsiveContainer>

                    </div>
                  ) : (
                    <div className="chart-empty">
                      Frame validation data has not been
                      provided by the current ESP32 payload.
                    </div>
                  )}

                  <p className="chart-footnote">
                    Showing {telemetryHistory.length} validation
                    results.
                  </p>

                </section>

                {/* NODE PANEL */}

                <section className="panel node-panel">

                  <div className="panel-heading">
                    <div>
                      <h2>Lighting nodes</h2>
                      <p>Registered devices</p>
                    </div>

                    <Lightbulb size={20} />
                  </div>

                  <div className="node-item">

                    <div className="node-icon">
                      <Lightbulb size={22} />
                    </div>

                    <div className="node-info">
                      <strong>VLC Node 01</strong>

                      <p>{TELEMETRY_TOPIC}</p>

                      <span
                        className={`node-tag ${
                          latestTelemetry
                            ? "live"
                            : "offline"
                        }`}
                      >
                        {latestTelemetry
                          ? "LIVE MQTT"
                          : "AWAITING MQTT"}
                      </span>
                    </div>

                  </div>

                  <NodeMetrics
                    leftLabel="Latest decoded message"
                    leftValue={
                      latestTelemetry?.decodedMessage ?? "—"
                    }
                    rightLabel="Device ID"
                    rightValue={
                      latestTelemetry?.deviceId ?? "—"
                    }
                  />

                  <NodeMetrics
                    leftLabel="Packet counter"
                    leftValue={
                      latestTelemetry?.packetCount ?? "—"
                    }
                    rightLabel="CRC status"
                    rightValue={
                      latestTelemetry?.crcStatus ?? "—"
                    }
                  />

                  <NodeMetrics
                    leftLabel="Last message"
                    leftValue={
                      latestTelemetry
                        ? formatTime(latestTelemetry.receivedAt)
                        : "—"
                    }
                    rightLabel="MQTT connection"
                    rightValue={
                      mqttConnected
                        ? "Connected"
                        : "Disconnected"
                    }
                  />

                  <div className="node-footer">
                    <Wifi size={16} />
                    {mqttConnected
                      ? "MQTT gateway connected"
                      : "MQTT gateway disconnected"}
                  </div>

                </section>

              </div>

              <CommunicationTable
                logs={communicationLogs}
                title="Recent communication events"
              />

            </>
          ) : null}

          {/* =================================================
              LIGHTING NODES PAGE
          ================================================= */}

          {activePage === "Lighting Nodes" && (
            <section className="panel">

              <div className="panel-heading">
                <div>
                  <h2>Registered lighting nodes</h2>
                  <p>Live node information from MQTT telemetry</p>
                </div>

                <Lightbulb size={20} />
              </div>

              <div className="node-item">

                <div className="node-icon">
                  <Lightbulb size={22} />
                </div>

                <div className="node-info">
                  <strong>
                    {latestTelemetry?.deviceId ?? "VLC Node 01"}
                  </strong>

                  <p>{TELEMETRY_TOPIC}</p>

                  <span
                    className={`node-tag ${
                      latestTelemetry ? "live" : "offline"
                    }`}
                  >
                    {latestTelemetry
                      ? "LIVE MQTT"
                      : "AWAITING MQTT"}
                  </span>
                </div>

              </div>

              <NodeMetrics
                leftLabel="MQTT connection"
                leftValue={
                  mqttConnected ? "Connected" : "Disconnected"
                }
                rightLabel="Latest decoded message"
                rightValue={
                  latestTelemetry?.decodedMessage ?? "Awaiting data"
                }
              />

              <NodeMetrics
                leftLabel="Messages received"
                leftValue={messagesReceived}
                rightLabel="CRC status"
                rightValue={
                  latestTelemetry?.crcStatus ?? "—"
                }
              />

              <NodeMetrics
                leftLabel="Device ID"
                leftValue={
                  latestTelemetry?.deviceId ?? "vlc_node_01"
                }
                rightLabel="Packet counter"
                rightValue={
                  latestTelemetry?.packetCount ?? "—"
                }
              />

              <NodeMetrics
                leftLabel="Last message"
                leftValue={
                  latestTelemetry
                    ? formatTime(latestTelemetry.receivedAt)
                    : "—"
                }
                rightLabel="Frame validation"
                rightValue={
                  latestTelemetry?.frameValidation ?? "—"
                }
              />

            </section>
          )}

          {/* =================================================
              TELEMETRY PAGE
          ================================================= */}

          {activePage === "Telemetry" && (
            <section className="panel">

              <div className="panel-heading">
                <div>
                  <h2>Latest telemetry</h2>
                  <p>
                    Decoded data received from the VLC gateway
                  </p>
                </div>

                <Activity size={20} />
              </div>

              {latestTelemetry ? (
                <div className="table-wrapper">

                  <table>
                    <tbody>

                      <tr>
                        <th>Device ID</th>
                        <td>{latestTelemetry.deviceId}</td>
                      </tr>

                      <tr>
                        <th>Dashboard reception time</th>
                        <td>
                          {formatTime(latestTelemetry.receivedAt)}
                        </td>
                      </tr>

                      <tr>
                        <th>MQTT topic</th>
                        <td>{TELEMETRY_TOPIC}</td>
                      </tr>

                      <tr>
                        <th>Message type</th>
                        <td>{latestTelemetry.messageType}</td>
                      </tr>

                      <tr>
                        <th>Received message (before correction)</th>
                        <td style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                          {displayReceivedData(latestTelemetry.receivedData)}
                        </td>
                      </tr>

                      <tr>
                        <th>Recovered message</th>
                        <td>
                          {latestTelemetry.recoveredMessage ??
                            "Not provided"}
                        </td>
                      </tr>

                      <tr>
                        <th>Decoded VLC message</th>
                        <td>
                          {latestTelemetry.decodedMessage}
                        </td>
                      </tr>

                      <tr>
                        <th>Packet counter</th>
                        <td>
                          {latestTelemetry.packetCount ??
                            "Not provided"}
                        </td>
                      </tr>

                      <tr>
                        <th>Received frame</th>
                        <td>
                          {latestTelemetry.receivedFrame ??
                            "Not provided"}
                        </td>
                      </tr>

                      <tr>
                        <th>Received CRC</th>
                        <td>
                          {latestTelemetry.receivedCrc ??
                            "Not provided"}
                        </td>
                      </tr>

                      <tr>
                        <th>Calculated CRC</th>
                        <td>
                          {latestTelemetry.calculatedCrc ??
                            "Not provided"}
                        </td>
                      </tr>

                      <tr>
                        <th>CRC verification</th>
                        <td>{latestTelemetry.crcStatus}</td>
                      </tr>

                      <tr>
                        <th>Frame validation</th>
                        <td>
                          {latestTelemetry.frameValidation}
                        </td>
                      </tr>

                      <tr>
                        <th>Packet status</th>
                        <td>
                          {latestTelemetry.packetStatus}
                        </td>
                      </tr>

                    </tbody>
                  </table>

                </div>
              ) : (
                <p>
                  Waiting for MQTT telemetry. Check that the
                  publisher is running.
                </p>
              )}

            </section>
          )}

          {/* =================================================
              ERROR CORRECTION PAGE
          ================================================= */}

          {activePage === "Error Correction" && (
            <>

              <div className="stats-grid">

                <StatCard
                  label="Corrected packets"
                  value={hasCorrectedStats ? correctedPackets : "—"}
                  note="Packets containing reported corrected codewords"
                  icon={<ShieldCheck size={19} />}
                />

                <StatCard
                  label="Corrected codewords"
                  value={hasCorrectedStats ? correctedCodewords : "—"}
                  note="Reported corrected Hamming blocks"
                  icon={<CheckCircle2 size={19} />}
                />

                <StatCard
                  label="Uncorrectable codewords"
                  value={hasUncorrectableStats ? uncorrectableCodewords : "—"}
                  note="Blocks reported as uncorrectable"
                  icon={<ShieldAlert size={19} />}
                />

                <StatCard
                  label="Rejected packets"
                  value={rejectedPackets}
                  note="Packets rejected during this session"
                  icon={<AlertTriangle size={19} />}
                />

              </div>

              <section className="panel correction-panel">

                <div className="panel-heading">
                  <div>
                    <h2>Hamming (7,4) Error Correction</h2>

                    <p>
                      Latest decoding and error recovery information
                    </p>
                  </div>

                  <Binary size={22} />
                </div>

                {latestTelemetry ? (
                  <>

                    {/* MESSAGE COMPARISON */}

                    <h3 className="section-subheading">
                      Message comparison
                    </h3>

                    <div
                      className="correction-message-grid"
                      style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 240px), 1fr))" }}
                    >
                      <div className="correction-message">
                        <span>Received message (before correction)</span>
                        <strong style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                          {displayReceivedData(latestTelemetry.receivedData)}
                        </strong>
                      </div>

                      <div className="correction-message">
                        <span>Recovered message (after correction)</span>
                        <strong style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                          {latestTelemetry.packetStatus === "REJECTED"
                            ? "Packet rejected"
                            : latestTelemetry.recoveredMessage ?? "Not provided"}
                        </strong>
                      </div>
                    </div>

                    {/* HAMMING RESULTS */}

                    <div className="correction-details">

                      <h3>Hamming decoding results</h3>

                      <div className="correction-row">
                        <span>Total codewords</span>

                        <strong>
                          {latestTelemetry.hamming.totalCodewords ??
                            "Not provided"}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>Corrected codewords</span>

                        <strong>
                          {latestTelemetry.hamming.correctedCodewords ??
                            "Not provided"}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>Uncorrectable codewords</span>

                        <strong>
                          {latestTelemetry.hamming.uncorrectableCodewords ??
                            "Not provided"}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>CRC verification</span>

                        <strong
                          className={
                            latestTelemetry.crcStatus === "PASSED"
                              ? "result-success"
                              : latestTelemetry.crcStatus === "ERROR"
                                ? "result-error"
                                : ""
                          }
                        >
                          {latestTelemetry.crcStatus}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>Packet status</span>

                        <strong>
                          {latestTelemetry.packetStatus}
                        </strong>
                      </div>

                    </div>

                    {/* RESULT MESSAGE */}

                    <div
                      className={`correction-footer ${
                        latestTelemetry.packetStatus === "REJECTED"
                          ? "rejected"
                          : ""
                      }`}
                    >

                      {latestTelemetry.packetStatus === "REJECTED" ? (
                        <ShieldAlert size={21} />
                      ) : (
                        <ShieldCheck size={21} />
                      )}

                      <div>
                        <strong>
                          {latestTelemetry.packetStatus === "REJECTED"
                            ? "Packet rejected"
                            : latestTelemetry.packetStatus === "ACCEPTED"
                              ? "Packet accepted"
                              : "Verification status unavailable"}
                        </strong>

                        <p>
                          {latestTelemetry.packetStatus === "REJECTED"
                            ? "The packet failed the receiver's acceptance criteria."
                            : latestTelemetry.packetStatus === "ACCEPTED"
                              ? latestTelemetry.hamming.correctedCodewords
                                ? `${latestTelemetry.hamming.correctedCodewords} codeword(s) corrected before acceptance.`
                                : "The receiver reported successful packet verification."
                              : "Waiting for explicit packet verification information."}
                        </p>
                      </div>

                    </div>

                    {/* CRC INFORMATION */}

                    <div className="correction-details crc-details">

                      <h3>CRC verification details</h3>

                      <div className="correction-row">
                        <span>Received CRC</span>

                        <strong>
                          {latestTelemetry.receivedCrc ??
                            "Not provided"}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>Calculated CRC</span>

                        <strong>
                          {latestTelemetry.calculatedCrc ??
                            "Not provided"}
                        </strong>
                      </div>

                      <div className="correction-row">
                        <span>Verification result</span>

                        <strong>{latestTelemetry.crcStatus}</strong>
                      </div>

                    </div>

                  </>
                ) : (
                  <div className="chart-empty">
                    Waiting for Hamming decoding telemetry
                    from the VLC receiver.
                  </div>
                )}

              </section>

            </>
          )}

          {/* =================================================
              COMMUNICATION LOGS PAGE
          ================================================= */}

          {activePage === "Communication Logs" && (
            <CommunicationTable
              logs={communicationLogs}
              title="Communication logs"
            />
          )}

          <footer className="page-footer">
            VLC Industrial Monitoring · Development Preview
          </footer>

        </section>
      </main>
    </div>
  );
}

// ======================================================
// COMMUNICATION TABLE
// ======================================================

function CommunicationTable({
  logs,
  title,
}: {
  logs: CommunicationLog[];
  title: string;
}) {
  return (
    <section className="panel log-panel">

      <div className="panel-heading">
        <div>
          <h2>{title}</h2>

          <p>
            Latest parsed MQTT messages and communication errors
          </p>
        </div>

        <Radio size={20} />
      </div>

      <div className="table-wrapper">

        <table>
          <thead>
            <tr>
              <th>TIME</th>
              <th>DEVICE</th>
              <th>EVENT</th>
              <th>STATUS</th>
            </tr>
          </thead>

          <tbody>

            {logs.length === 0 ? (
              <tr>
                <td colSpan={4}>
                  Waiting for MQTT messages...
                </td>
              </tr>
            ) : (
              logs.map((log) => (
                <tr key={log.id}>

                  <td>{log.time}</td>

                  <td>{log.device}</td>

                  <td>{log.event}</td>

                  <td>
                    <span
                      className={`table-status ${
                        log.status === "RECEIVED"
                          ? "success"
                          : log.status === "CORRECTED"
                            ? "corrected"
                            : "warning"
                      }`}
                    >
                      {log.status}
                    </span>
                  </td>

                </tr>
              ))
            )}

          </tbody>
        </table>

      </div>
    </section>
  );
}

export default App;
