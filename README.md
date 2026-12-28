# VLCMonitor – Real-Time VLC Communication Dashboard

A React-based web dashboard for real-time monitoring and visualization of an ESP32-based Visible Light Communication (VLC) system using MQTT.

VLCMonitor provides a centralized interface for monitoring received VLC messages, device telemetry, communication status, and error detection and correction statistics.

## Overview

VLCMonitor is the web-based monitoring component of a Visible Light Communication (VLC) project developed for smart industrial environments.

The dashboard receives telemetry data from an ESP32-based VLC receiver through an MQTT broker and displays communication information in real time.

It integrates embedded communication with web technologies to provide visibility into transmitted messages, packet statistics, and communication reliability.

## Key Features

- **Real-Time MQTT Communication:** Receives telemetry data from the ESP32 VLC receiver through MQTT over WebSockets.
- **Communication Overview:** Displays system status and communication statistics.
- **Lighting Node Monitoring:** Provides information about connected VLC monitoring nodes.
- **Live Telemetry:** Displays decoded VLC messages and device telemetry.
- **Error Detection and Correction:** Visualizes Hamming (7,4) error correction statistics and CRC-16 validation results.
- **Communication Logs:** Maintains a view of received communication events and message statuses.
- **Interactive Dashboard:** Provides a structured interface for monitoring communication performance.

## Dashboard Modules

| Module | Description |
|---|---|
| Overview | Overall communication status and system statistics |
| Lighting Nodes | Monitoring of VLC device information |
| Telemetry | Received messages and device telemetry |
| Error Correction | Hamming correction and CRC validation statistics |
| Communication Logs | Communication events and message records |

## System Architecture

The dashboard is part of an ESP32-based optical wireless communication system.

```text
VLC Transmitter
      |
      | Visible Light Communication
      | OOK Modulation
      v
VLC Receiver (ESP32)
      |
      | Decoding and Error Processing
      v
MQTT Broker (Mosquitto)
      |
      | MQTT over WebSockets
      v
React Web Dashboard
      |
      v
Real-Time Monitoring
```

## Communication and Data Processing

The dashboard communicates with the ESP32 receiver through an MQTT broker.

The receiver publishes structured JSON telemetry containing information such as:

- Device identification
- Received and recovered VLC messages
- Packet counts
- Hamming error correction statistics
- CRC received and calculated values
- Frame validation status
- Communication status

Example telemetry structure:

```json
{
  "device_id": "node01",
  "type": "vlc_message",
  "message": "456",
  "recovered_message": "456",
  "packet_count": 1,
  "total_codewords": 12,
  "corrected_codewords": 1,
  "crc_received": "0xAA8C",
  "crc_calculated": "0xAA8C",
  "crc_valid": true,
  "frame_valid": true,
  "status": "ACCEPTED"
}
```

The dashboard processes incoming telemetry and presents relevant communication information through its monitoring modules.

## Technologies Used

| Technology | Purpose |
|---|---|
| React | Frontend development |
| Vite | Development and build tooling |
| JavaScript | Application logic |
| MQTT | Message-based communication |
| MQTT over WebSockets | Browser-to-broker communication |
| Mosquitto | MQTT broker |

## Getting Started

### Prerequisites

Make sure you have the following installed:

- Node.js
- npm
- Git
- A running MQTT broker with WebSocket support

### 1. Clone the Repository

```bash
git clone https://github.com/sevantharushika/vlc-dashboard.git
```

### 2. Navigate to the Project Directory

```bash
cd vlc-dashboard
```

### 3. Install Dependencies

```bash
npm install
```

### 4. Configure MQTT Connection

Configure the dashboard with the WebSocket URL of your MQTT broker.

Example:

```javascript
const MQTT_URL = "ws://localhost:9001";
```

For a remote or network-accessible broker, replace the example URL with the appropriate broker WebSocket address.

Ensure that the broker is configured to accept WebSocket connections.

### 5. Run the Development Server

```bash
npm run dev
```

Vite will provide a local development URL, typically:

```text
http://localhost:5173
```

Open the URL in your browser to access the dashboard.

## MQTT Configuration

The dashboard requires an MQTT broker that supports WebSocket connections.

Example Mosquitto listener configuration:

```conf
listener 1883
protocol mqtt

listener 9001
protocol websockets
```

The ESP32 receiver and the dashboard must connect to the appropriate MQTT broker and use matching telemetry topics.

**Note:** Update the broker URL according to your network configuration. For remote deployments, use a securely configured broker and WSS rather than exposing an unauthenticated MQTT service publicly.

## Related Hardware Project

This dashboard was developed as part of a larger VLC communication system involving:

- ESP32-based VLC transmitter
- ESP32-based VLC receiver
- Visible Light Communication using On-Off Keying (OOK)
- Hamming (7,4) error correction
- CRC-16 error detection
- MQTT-based telemetry communication

The hardware system handles optical data transmission and reception, while VLCMonitor provides the web-based interface for communication monitoring.

## Project Team

- **Sevan Fernando** – MQTT Communication and IoT Integration
- **Sisura Hettigoda**
- **Samithu Methushan Wickramasinghe**

## Future Improvements

- Historical telemetry storage and analysis
- Advanced communication performance visualization
- Multiple VLC node management
- Improved device connectivity monitoring
- Enhanced dashboard analytics

## License

This project is developed for educational and engineering purposes.

---

**Repository:** [vlc-dashboard](https://github.com/sevantharushika/vlc-dashboard)
