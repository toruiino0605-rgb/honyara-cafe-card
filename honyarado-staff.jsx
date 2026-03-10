import { useState, useEffect, useRef, useCallback } from "react";

const SECRET_KEY = "honyarado-secret-2024-stamp-card";
const QR_REFRESH_INTERVAL = 30;
const PREFIX = "HONYARADO";

async function getHmacKey() {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(SECRET_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

async function generateSignedPayload() {
  const timestamp = Math.floor(Date.now() / 1000);
  const message = `${PREFIX}:${timestamp}`;
  const key = await getHmacKey();
  const enc = new TextEncoder();
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  const hmacHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `${message}:${hmacHex}`;
}

async function generateQRDataURL(text) {
  const size = 280;
  const modules = generateQRMatrix(text);
  const modCount = modules.length;
  const cellSize = Math.floor(size / (modCount + 8));
  const margin = 4;
  const totalSize = cellSize * (modCount + margin * 2);

  const canvas = document.createElement("canvas");
  canvas.width = totalSize;
  canvas.height = totalSize;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#f5f0e6";
  ctx.fillRect(0, 0, totalSize, totalSize);

  ctx.fillStyle = "#1a3a2a";
  for (let r = 0; r < modCount; r++) {
    for (let c = 0; c < modCount; c++) {
      if (modules[r][c]) {
        ctx.fillRect(
          (c + margin) * cellSize,
          (r + margin) * cellSize,
          cellSize,
          cellSize
        );
      }
    }
  }

  return canvas.toDataURL();
}

function generateQRMatrix(data) {
  const enc = new TextEncoder().encode(data);
  const size = 41;
  const matrix = Array.from({ length: size }, () => Array(size).fill(false));

  function setPattern(row, col, pattern) {
    for (let r = 0; r < pattern.length; r++) {
      for (let c = 0; c < pattern[0].length; c++) {
        if (row + r < size && col + c < size && row + r >= 0 && col + c >= 0) {
          matrix[row + r][col + c] = pattern[r][c] === 1;
        }
      }
    }
  }

  const finder = [
    [1, 1, 1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 1, 1, 1, 0, 1],
    [1, 0, 0, 0, 0, 0, 1],
    [1, 1, 1, 1, 1, 1, 1],
  ];

  setPattern(0, 0, finder);
  setPattern(0, size - 7, finder);
  setPattern(size - 7, 0, finder);

  for (let i = 8; i < size - 8; i++) {
    matrix[6][i] = i % 2 === 0;
    matrix[i][6] = i % 2 === 0;
  }

  let seed = 0;
  for (let i = 0; i < enc.length; i++) {
    seed = (seed * 31 + enc[i]) & 0xffffffff;
  }
  function nextRand() {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed;
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) continue;
      if (r < 9 && c < 9) continue;
      if (r < 9 && c > size - 9) continue;
      if (r > size - 9 && c < 9) continue;
      if (r === 6 || c === 6) continue;
      matrix[r][c] = nextRand() % 3 !== 0;
    }
  }

  return matrix;
}

const IvyDecoration = ({ style, flip }) => (
  <svg
    viewBox="0 0 120 200"
    style={{
      ...style,
      transform: flip ? "scaleX(-1)" : "none",
      position: "absolute",
      opacity: 0.15,
    }}
    width="120"
    height="200"
  >
    <path
      d="M60 0 C60 40, 30 60, 20 80 C10 100, 25 120, 40 110 C55 100, 45 80, 60 60 C75 80, 65 100, 80 110 C95 120, 110 100, 100 80 C90 60, 60 40, 60 0"
      fill="none"
      stroke="#4a7a5a"
      strokeWidth="2"
    />
    <path
      d="M60 60 C60 100, 40 120, 30 140 C20 160, 35 180, 50 170 C65 160, 55 140, 60 120"
      fill="none"
      stroke="#4a7a5a"
      strokeWidth="2"
    />
    {[80, 110, 140, 170].map((y, i) => (
      <g key={i}>
        <path
          d={`M${55 - i * 3} ${y} C${40 - i * 2} ${y - 15}, ${30 - i * 2} ${y - 5}, ${35 - i * 2} ${y + 5} C${40 - i * 2} ${y + 10}, ${50 - i * 2} ${y + 5}, ${55 - i * 3} ${y}`}
          fill="#3a6a4a"
          opacity={0.4 - i * 0.05}
        />
        <path
          d={`M${65 + i * 3} ${y + 10} C${80 + i * 2} ${y - 5}, ${90 + i * 2} ${y + 5}, ${85 + i * 2} ${y + 15} C${80 + i * 2} ${y + 20}, ${70 + i * 2} ${y + 15}, ${65 + i * 3} ${y + 10}`}
          fill="#3a6a4a"
          opacity={0.35 - i * 0.05}
        />
      </g>
    ))}
  </svg>
);

export default function StaffApp() {
  const [qrImage, setQrImage] = useState(null);
  const [countdown, setCountdown] = useState(QR_REFRESH_INTERVAL);
  const [currentPayload, setCurrentPayload] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const countdownRef = useRef(null);
  const [mounted, setMounted] = useState(false);

  const generateQR = useCallback(async () => {
    setIsGenerating(true);
    try {
      const payload = await generateSignedPayload();
      const dataUrl = await generateQRDataURL(payload);
      setQrImage(dataUrl);
      setCurrentPayload(payload);
      setCountdown(QR_REFRESH_INTERVAL);
    } catch (e) {
      console.error("QR generation error:", e);
    }
    setIsGenerating(false);
  }, []);

  useEffect(() => {
    setMounted(true);
    generateQR();
    const interval = setInterval(generateQR, QR_REFRESH_INTERVAL * 1000);
    return () => clearInterval(interval);
  }, [generateQR]);

  useEffect(() => {
    countdownRef.current = setInterval(() => {
      setCountdown((c) => (c > 0 ? c - 1 : QR_REFRESH_INTERVAL));
    }, 1000);
    return () => clearInterval(countdownRef.current);
  }, []);

  const timeStr = new Date().toLocaleTimeString("ja-JP");
  const progress = ((QR_REFRESH_INTERVAL - countdown) / QR_REFRESH_INTERVAL) * 100;

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(170deg, #0f2318 0%, #1a3a2a 40%, #1f2f25 100%)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "'Playfair Display', 'Noto Serif JP', serif",
        position: "relative",
        overflow: "hidden",
      }}
    >
      <link
        href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Noto+Serif+JP:wght@400;600;700&display=swap"
        rel="stylesheet"
      />

      <div
        style={{
          position: "absolute",
          inset: 0,
          backgroundImage: `radial-gradient(circle at 20% 50%, rgba(200,164,94,0.06) 0%, transparent 50%),
            radial-gradient(circle at 80% 20%, rgba(200,164,94,0.04) 0%, transparent 40%)`,
        }}
      />

      <IvyDecoration style={{ top: -20, left: 10 }} />
      <IvyDecoration style={{ top: -20, right: 10 }} flip />
      <IvyDecoration style={{ bottom: -20, left: 30, transform: "rotate(180deg)" }} />
      <IvyDecoration style={{ bottom: -20, right: 30, transform: "rotate(180deg) scaleX(-1)" }} />

      <div
        style={{
          position: "relative",
          zIndex: 1,
          width: "100%",
          maxWidth: 420,
          padding: "0 20px",
          opacity: mounted ? 1 : 0,
          transform: mounted ? "translateY(0)" : "translateY(20px)",
          transition: "all 0.8s ease-out",
        }}
      >
        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div
            style={{
              fontSize: 11,
              letterSpacing: 6,
              color: "#c8a45e",
              textTransform: "uppercase",
              marginBottom: 8,
              fontWeight: 600,
            }}
          >
            Staff Terminal
          </div>
          <h1
            style={{
              fontSize: 28,
              color: "#f5f0e6",
              margin: 0,
              fontWeight: 700,
              letterSpacing: 2,
            }}
          >
            ほんやら洞
          </h1>
          <div
            style={{
              width: 60,
              height: 1,
              background: "linear-gradient(90deg, transparent, #c8a45e, transparent)",
              margin: "12px auto",
            }}
          />
          <div style={{ fontSize: 12, color: "#8a9a8a", letterSpacing: 2 }}>
            STAMP CARD SYSTEM
          </div>
        </div>

        {/* QR Card */}
        <div
          style={{
            background: "linear-gradient(145deg, rgba(245,240,230,0.07), rgba(245,240,230,0.03))",
            backdropFilter: "blur(10px)",
            border: "1px solid rgba(200,164,94,0.2)",
            borderRadius: 16,
            padding: 32,
            textAlign: "center",
            position: "relative",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              right: 0,
              height: 2,
              background: `linear-gradient(90deg, transparent, #c8a45e ${progress}%, transparent ${progress}%)`,
              transition: "background 1s linear",
            }}
          />

          <div
            style={{
              fontSize: 11,
              color: "#c8a45e",
              letterSpacing: 3,
              marginBottom: 20,
              textTransform: "uppercase",
              fontWeight: 600,
            }}
          >
            Scan to Collect Stamp
          </div>

          {/* QR Code Display */}
          <div
            style={{
              width: 240,
              height: 240,
              margin: "0 auto 24px",
              background: "#f5f0e6",
              borderRadius: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              position: "relative",
              boxShadow: "0 4px 24px rgba(0,0,0,0.3), inset 0 0 0 1px rgba(200,164,94,0.1)",
            }}
          >
            {qrImage ? (
              <img
                src={qrImage}
                alt="QR Code"
                style={{
                  width: 220,
                  height: 220,
                  borderRadius: 8,
                  opacity: isGenerating ? 0.5 : 1,
                  transition: "opacity 0.3s",
                }}
              />
            ) : (
              <div style={{ color: "#1a3a2a", fontSize: 14 }}>生成中...</div>
            )}

            {/* Center logo overlay */}
            <div
              style={{
                position: "absolute",
                width: 40,
                height: 40,
                background: "#1a3a2a",
                borderRadius: "50%",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                border: "3px solid #f5f0e6",
                boxShadow: "0 2px 8px rgba(0,0,0,0.2)",
              }}
            >
              <span style={{ fontSize: 16 }}>☕</span>
            </div>
          </div>

          {/* Countdown */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 12,
              marginBottom: 16,
            }}
          >
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: "50%",
                border: "2px solid rgba(200,164,94,0.3)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                position: "relative",
              }}
            >
              <svg width="48" height="48" style={{ position: "absolute", transform: "rotate(-90deg)" }}>
                <circle
                  cx="24"
                  cy="24"
                  r="21"
                  fill="none"
                  stroke="#c8a45e"
                  strokeWidth="2"
                  strokeDasharray={`${(countdown / QR_REFRESH_INTERVAL) * 132} 132`}
                  strokeLinecap="round"
                  style={{ transition: "stroke-dasharray 1s linear" }}
                />
              </svg>
              <span
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  color: countdown <= 5 ? "#e07a5f" : "#c8a45e",
                  fontFamily: "'Playfair Display', serif",
                  transition: "color 0.3s",
                }}
              >
                {countdown}
              </span>
            </div>
            <div style={{ textAlign: "left" }}>
              <div style={{ fontSize: 13, color: "#f5f0e6", fontWeight: 600 }}>
                次の更新まで
              </div>
              <div style={{ fontSize: 11, color: "#8a9a8a" }}>
                {countdown <= 5 ? "まもなく更新..." : "QRコードは自動更新されます"}
              </div>
            </div>
          </div>

          {/* Status bar */}
          <div
            style={{
              background: "rgba(200,164,94,0.08)",
              borderRadius: 8,
              padding: "10px 16px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              fontSize: 11,
            }}
          >
            <div style={{ color: "#8a9a8a" }}>
              <span
                style={{
                  display: "inline-block",
                  width: 6,
                  height: 6,
                  borderRadius: "50%",
                  background: "#5cb85c",
                  marginRight: 6,
                  animation: "pulse 2s infinite",
                }}
              />
              稼働中
            </div>
            <div style={{ color: "#8a9a8a", fontFamily: "monospace", fontSize: 10 }}>
              {timeStr}
            </div>
          </div>
        </div>

        {/* Manual refresh */}
        <div style={{ textAlign: "center", marginTop: 20 }}>
          <button
            onClick={generateQR}
            disabled={isGenerating}
            style={{
              background: "transparent",
              border: "1px solid rgba(200,164,94,0.3)",
              color: "#c8a45e",
              padding: "10px 28px",
              borderRadius: 8,
              fontSize: 12,
              letterSpacing: 2,
              cursor: isGenerating ? "not-allowed" : "pointer",
              opacity: isGenerating ? 0.5 : 1,
              transition: "all 0.3s",
              fontFamily: "'Noto Serif JP', serif",
            }}
            onMouseOver={(e) => {
              if (!isGenerating) {
                e.target.style.background = "rgba(200,164,94,0.1)";
                e.target.style.borderColor = "rgba(200,164,94,0.6)";
              }
            }}
            onMouseOut={(e) => {
              e.target.style.background = "transparent";
              e.target.style.borderColor = "rgba(200,164,94,0.3)";
            }}
          >
            手動更新
          </button>
        </div>

        {/* Debug info (collapsible) */}
        <details style={{ marginTop: 24 }}>
          <summary
            style={{
              fontSize: 10,
              color: "#5a6a5a",
              cursor: "pointer",
              textAlign: "center",
              listStyle: "none",
              letterSpacing: 1,
            }}
          >
            ▸ デバッグ情報
          </summary>
          <div
            style={{
              marginTop: 8,
              background: "rgba(0,0,0,0.3)",
              borderRadius: 8,
              padding: 12,
              fontSize: 10,
              fontFamily: "monospace",
              color: "#6a7a6a",
              wordBreak: "break-all",
              lineHeight: 1.6,
            }}
          >
            <div>Payload:</div>
            <div style={{ color: "#8a9a6a" }}>{currentPayload}</div>
          </div>
        </details>

        {/* Footer */}
        <div
          style={{
            textAlign: "center",
            marginTop: 32,
            fontSize: 10,
            color: "#4a5a4a",
            letterSpacing: 1,
          }}
        >
          ほんやら洞 STAMP SYSTEM — STAFF ONLY
        </div>
      </div>

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
      `}</style>
    </div>
  );
}
