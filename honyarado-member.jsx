import { useState, useEffect, useCallback, useRef } from "react";

const SECRET_KEY = "honyarado-secret-2024-stamp-card";
const PREFIX = "HONYARADO";
const MAX_VALIDITY_SEC = 60;
const STAMPS_PER_CARD = 10;
const DRINK_REWARD_AT = 5;

const BADGES = [
  { card: 1, name: "FRIEND", icon: "🌿", color: "#5cb85c" },
  { card: 2, name: "AMBASSADOR", icon: "⭐", color: "#c8a45e" },
  { card: 3, name: "EVANGELIST", icon: "👑", color: "#e07a5f" },
];

const DEFAULT_DATA = {
  points: 0,
  cardNumber: 1,
  totalCards: 0,
  badge: null,
  drinkRewardUsed: false,
  history: [],
};

async function verifyPayload(payload) {
  const parts = payload.split(":");
  if (parts.length !== 3 || parts[0] !== PREFIX) {
    return { valid: false, error: "無効なQRコードです" };
  }

  const timestamp = parseInt(parts[1], 10);
  const receivedHmac = parts[2];
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.abs(now - timestamp);

  if (diff > MAX_VALIDITY_SEC) {
    return { valid: false, error: `QRコードの有効期限が切れています（${diff}秒経過）` };
  }

  const message = `${PREFIX}:${timestamp}`;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(SECRET_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const sigBytes = new Uint8Array(
    receivedHmac.match(/.{2}/g).map((b) => parseInt(b, 16))
  );

  const valid = await crypto.subtle.verify("HMAC", key, sigBytes, enc.encode(message));
  if (!valid) {
    return { valid: false, error: "署名が一致しません（不正なQRコード）" };
  }

  return { valid: true, timestamp };
}

/* ─── Storage helpers ─── */
async function loadData() {
  try {
    const result = await window.storage.get("stampcard-data");
    return result ? JSON.parse(result.value) : { ...DEFAULT_DATA };
  } catch {
    return { ...DEFAULT_DATA };
  }
}

async function saveData(data) {
  try {
    await window.storage.set("stampcard-data", JSON.stringify(data));
  } catch (e) {
    console.error("Save failed:", e);
  }
}

/* ─── Ivy SVG ─── */
const IvyCorner = ({ position }) => {
  const transforms = {
    topLeft: "",
    topRight: "scaleX(-1)",
    bottomLeft: "scaleY(-1)",
    bottomRight: "scale(-1,-1)",
  };
  return (
    <svg
      viewBox="0 0 100 100"
      style={{
        position: "absolute",
        width: 60,
        height: 60,
        opacity: 0.12,
        transform: transforms[position],
        ...(position.includes("top") ? { top: 0 } : { bottom: 0 }),
        ...(position.includes("Left") ? { left: 0 } : { right: 0 }),
      }}
    >
      <path d="M0 0 C20 10, 30 30, 25 50 C20 60, 10 55, 15 45 C20 35, 15 20, 0 10Z" fill="#4a7a5a" />
      <path d="M0 0 C30 5, 50 20, 45 40 C42 50, 32 45, 37 38 C42 30, 35 15, 10 5Z" fill="#3a6a4a" opacity="0.7" />
      <path d="M5 15 C15 25, 15 40, 10 50" stroke="#4a7a5a" strokeWidth="1" fill="none" />
    </svg>
  );
};

/* ─── Stamp Icon ─── */
const StampMark = ({ filled, index, isNew, milestone }) => {
  const isMilestone5 = index === DRINK_REWARD_AT - 1;
  const isMilestone10 = index === STAMPS_PER_CARD - 1;

  return (
    <div
      style={{
        width: 52,
        height: 52,
        borderRadius: "50%",
        border: `2px solid ${
          isMilestone10
            ? "rgba(224,122,95,0.5)"
            : isMilestone5
            ? "rgba(200,164,94,0.5)"
            : "rgba(200,164,94,0.2)"
        }`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        background: filled
          ? "radial-gradient(circle, rgba(200,164,94,0.2), rgba(26,58,42,0.3))"
          : "rgba(0,0,0,0.15)",
        transition: "all 0.5s ease",
        animation: isNew ? "stampPop 0.6s ease-out" : "none",
        boxShadow: filled ? "0 0 12px rgba(200,164,94,0.15)" : "none",
      }}
    >
      {filled ? (
        <span style={{ fontSize: 22, filter: "drop-shadow(0 1px 2px rgba(0,0,0,0.3))" }}>
          {isMilestone10 ? "🍛" : isMilestone5 ? "☕" : "🌿"}
        </span>
      ) : (
        <span
          style={{
            fontSize: 12,
            color: isMilestone10
              ? "rgba(224,122,95,0.5)"
              : isMilestone5
              ? "rgba(200,164,94,0.5)"
              : "rgba(200,164,94,0.2)",
            fontFamily: "'Playfair Display', serif",
            fontWeight: 700,
          }}
        >
          {index + 1}
        </span>
      )}
      {(isMilestone5 || isMilestone10) && !filled && (
        <div
          style={{
            position: "absolute",
            bottom: -14,
            fontSize: 7,
            color: isMilestone10 ? "rgba(224,122,95,0.6)" : "rgba(200,164,94,0.5)",
            letterSpacing: 0.5,
            whiteSpace: "nowrap",
            fontWeight: 600,
          }}
        >
          {isMilestone10 ? "CURRY" : "DRINK"}
        </div>
      )}
    </div>
  );
};

/* ─── QR Scanner Modal ─── */
const ScannerModal = ({ onClose, onResult }) => {
  const [status, setStatus] = useState("prompt");
  const [manualInput, setManualInput] = useState("");
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanIntervalRef = useRef(null);
  const canvasRef = useRef(document.createElement("canvas"));

  const stopCamera = useCallback(() => {
    if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  const startCamera = useCallback(async () => {
    setStatus("scanning");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      // Note: In a real implementation, we'd use a QR scanning library here
      // For this prototype, we'll provide manual input as fallback
    } catch (err) {
      console.error("Camera error:", err);
      setStatus("manual");
    }
  }, []);

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  const handleManualSubmit = async () => {
    if (!manualInput.trim()) return;
    stopCamera();
    onResult(manualInput.trim());
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: "rgba(0,0,0,0.85)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        backdropFilter: "blur(8px)",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 380,
          background: "linear-gradient(145deg, #1a3a2a, #0f2318)",
          borderRadius: 16,
          border: "1px solid rgba(200,164,94,0.2)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            padding: "16px 20px",
            borderBottom: "1px solid rgba(200,164,94,0.1)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <span
            style={{
              color: "#c8a45e",
              fontSize: 13,
              letterSpacing: 2,
              fontFamily: "'Playfair Display', serif",
              fontWeight: 600,
            }}
          >
            QRコード読み取り
          </span>
          <button
            onClick={() => {
              stopCamera();
              onClose();
            }}
            style={{
              background: "none",
              border: "none",
              color: "#8a9a8a",
              fontSize: 20,
              cursor: "pointer",
              padding: 4,
              lineHeight: 1,
            }}
          >
            ✕
          </button>
        </div>

        <div style={{ padding: 20 }}>
          {status === "prompt" && (
            <div style={{ textAlign: "center" }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}>📷</div>
              <p style={{ color: "#c8b89a", fontSize: 13, marginBottom: 20, lineHeight: 1.8 }}>
                店内のQRコードをカメラで読み取るか、
                <br />
                コードを手入力してください
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                <button
                  onClick={startCamera}
                  style={{
                    background: "linear-gradient(135deg, #c8a45e, #a8843e)",
                    border: "none",
                    color: "#1a3a2a",
                    padding: "14px 24px",
                    borderRadius: 10,
                    fontSize: 14,
                    fontWeight: 700,
                    cursor: "pointer",
                    letterSpacing: 1,
                    fontFamily: "'Noto Serif JP', serif",
                  }}
                >
                  📷 カメラで読み取る
                </button>
                <button
                  onClick={() => setStatus("manual")}
                  style={{
                    background: "transparent",
                    border: "1px solid rgba(200,164,94,0.3)",
                    color: "#c8a45e",
                    padding: "12px 24px",
                    borderRadius: 10,
                    fontSize: 13,
                    cursor: "pointer",
                    letterSpacing: 1,
                    fontFamily: "'Noto Serif JP', serif",
                  }}
                >
                  手入力する
                </button>
              </div>
            </div>
          )}

          {status === "scanning" && (
            <div style={{ textAlign: "center" }}>
              <div
                style={{
                  position: "relative",
                  width: "100%",
                  aspectRatio: "4/3",
                  borderRadius: 12,
                  overflow: "hidden",
                  marginBottom: 16,
                  background: "#000",
                }}
              >
                <video
                  ref={videoRef}
                  style={{ width: "100%", height: "100%", objectFit: "cover" }}
                  playsInline
                  muted
                />
                <div
                  style={{
                    position: "absolute",
                    inset: "15%",
                    border: "2px solid rgba(200,164,94,0.6)",
                    borderRadius: 12,
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    top: "15%",
                    left: "15%",
                    right: "15%",
                    height: 2,
                    background: "#c8a45e",
                    animation: "scanLine 2s ease-in-out infinite",
                    boxShadow: "0 0 8px rgba(200,164,94,0.5)",
                  }}
                />
              </div>
              <p style={{ color: "#8a9a8a", fontSize: 11, marginBottom: 12 }}>
                QRコードが検出されない場合
              </p>
              <button
                onClick={() => {
                  stopCamera();
                  setStatus("manual");
                }}
                style={{
                  background: "transparent",
                  border: "1px solid rgba(200,164,94,0.3)",
                  color: "#c8a45e",
                  padding: "10px 20px",
                  borderRadius: 8,
                  fontSize: 12,
                  cursor: "pointer",
                  fontFamily: "'Noto Serif JP', serif",
                }}
              >
                手入力に切り替え
              </button>
            </div>
          )}

          {status === "manual" && (
            <div>
              <p
                style={{
                  color: "#c8b89a",
                  fontSize: 12,
                  marginBottom: 12,
                  lineHeight: 1.6,
                }}
              >
                店員用画面の「デバッグ情報」に表示されているPayloadをペーストしてください
              </p>
              <textarea
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="HONYARADO:1234567890:abc..."
                style={{
                  width: "100%",
                  height: 80,
                  background: "rgba(0,0,0,0.3)",
                  border: "1px solid rgba(200,164,94,0.2)",
                  borderRadius: 8,
                  color: "#f5f0e6",
                  padding: 12,
                  fontSize: 12,
                  fontFamily: "monospace",
                  resize: "none",
                  boxSizing: "border-box",
                  outline: "none",
                }}
              />
              <button
                onClick={handleManualSubmit}
                disabled={!manualInput.trim()}
                style={{
                  width: "100%",
                  marginTop: 12,
                  background: manualInput.trim()
                    ? "linear-gradient(135deg, #c8a45e, #a8843e)"
                    : "rgba(200,164,94,0.2)",
                  border: "none",
                  color: manualInput.trim() ? "#1a3a2a" : "#6a7a6a",
                  padding: "14px",
                  borderRadius: 10,
                  fontSize: 14,
                  fontWeight: 700,
                  cursor: manualInput.trim() ? "pointer" : "not-allowed",
                  letterSpacing: 1,
                  fontFamily: "'Noto Serif JP', serif",
                }}
              >
                認証する
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

/* ─── Result Modal ─── */
const ResultModal = ({ result, onClose }) => {
  const isSuccess = result?.success;
  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1001,
        background: "rgba(0,0,0,0.85)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        backdropFilter: "blur(8px)",
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: "linear-gradient(145deg, #1a3a2a, #0f2318)",
          borderRadius: 16,
          border: `1px solid ${isSuccess ? "rgba(92,184,92,0.3)" : "rgba(224,122,95,0.3)"}`,
          padding: 32,
          maxWidth: 340,
          width: "100%",
          textAlign: "center",
          animation: "modalPop 0.4s ease-out",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          style={{
            fontSize: 56,
            marginBottom: 16,
            animation: isSuccess ? "stampPop 0.6s ease-out" : "shake 0.5s ease",
          }}
        >
          {isSuccess ? "🌿" : "⚠️"}
        </div>
        <h3
          style={{
            color: isSuccess ? "#5cb85c" : "#e07a5f",
            fontSize: 18,
            margin: "0 0 8px",
            fontFamily: "'Playfair Display', serif",
          }}
        >
          {isSuccess ? "スタンプを獲得！" : "エラー"}
        </h3>
        <p style={{ color: "#c8b89a", fontSize: 13, lineHeight: 1.6, margin: "0 0 8px" }}>
          {result?.message}
        </p>
        {result?.newPoints !== undefined && (
          <p style={{ color: "#c8a45e", fontSize: 14, fontWeight: 700, margin: "0 0 4px" }}>
            {result.newPoints} / {STAMPS_PER_CARD} スタンプ
          </p>
        )}
        {result?.drinkReward && (
          <div
            style={{
              marginTop: 12,
              padding: "10px 16px",
              background: "rgba(200,164,94,0.1)",
              borderRadius: 8,
              border: "1px solid rgba(200,164,94,0.3)",
            }}
          >
            <span style={{ fontSize: 20 }}>☕</span>
            <p style={{ color: "#c8a45e", fontSize: 12, margin: "4px 0 0", fontWeight: 600 }}>
              ドリンク1杯無料特典を獲得！
            </p>
          </div>
        )}
        {result?.curryReward && (
          <div
            style={{
              marginTop: 12,
              padding: "10px 16px",
              background: "rgba(224,122,95,0.1)",
              borderRadius: 8,
              border: "1px solid rgba(224,122,95,0.3)",
            }}
          >
            <span style={{ fontSize: 20 }}>🍛</span>
            <p style={{ color: "#e07a5f", fontSize: 12, margin: "4px 0 0", fontWeight: 600 }}>
              カレー1皿無料特典を獲得！
            </p>
          </div>
        )}
        {result?.newBadge && (
          <div
            style={{
              marginTop: 12,
              padding: "12px 16px",
              background: "rgba(200,164,94,0.08)",
              borderRadius: 8,
              border: "1px solid rgba(200,164,94,0.2)",
              animation: "stampPop 0.8s ease-out 0.3s both",
            }}
          >
            <span style={{ fontSize: 28 }}>{result.newBadge.icon}</span>
            <p
              style={{
                color: result.newBadge.color,
                fontSize: 14,
                margin: "4px 0 0",
                fontWeight: 700,
                letterSpacing: 2,
                fontFamily: "'Playfair Display', serif",
              }}
            >
              {result.newBadge.name}
            </p>
            <p style={{ color: "#8a9a8a", fontSize: 10, margin: "2px 0 0" }}>
              新しいバッジを獲得しました！
            </p>
          </div>
        )}
        <button
          onClick={onClose}
          style={{
            marginTop: 20,
            background: "transparent",
            border: "1px solid rgba(200,164,94,0.3)",
            color: "#c8a45e",
            padding: "10px 32px",
            borderRadius: 8,
            fontSize: 13,
            cursor: "pointer",
            letterSpacing: 1,
            fontFamily: "'Noto Serif JP', serif",
          }}
        >
          閉じる
        </button>
      </div>
    </div>
  );
};

/* ─── Main App ─── */
export default function MemberApp() {
  const [data, setData] = useState(null);
  const [showScanner, setShowScanner] = useState(false);
  const [scanResult, setScanResult] = useState(null);
  const [newStampIndex, setNewStampIndex] = useState(-1);
  const [showHistory, setShowHistory] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    loadData().then((d) => {
      setData(d);
      setMounted(true);
    });
  }, []);

  const handleScanResult = useCallback(
    async (payload) => {
      const verification = await verifyPayload(payload);
      if (!verification.valid) {
        setScanResult({ success: false, message: verification.error });
        setShowScanner(false);
        return;
      }

      const current = { ...data };
      current.points += 1;

      const result = {
        success: true,
        message: `スタンプ ${current.points}/${STAMPS_PER_CARD}`,
        newPoints: current.points,
      };

      current.history.push({
        type: "stamp",
        timestamp: Date.now(),
        cardNumber: current.cardNumber,
      });

      // Check drink reward at 5
      if (current.points === DRINK_REWARD_AT && !current.drinkRewardUsed) {
        result.drinkReward = true;
        result.message += "\n☕ ドリンク特典を獲得しました！";
        current.history.push({
          type: "reward_drink",
          timestamp: Date.now(),
          cardNumber: current.cardNumber,
        });
      }

      // Check curry reward & card completion at 10
      if (current.points >= STAMPS_PER_CARD) {
        result.curryReward = true;
        result.message += "\n🍛 カレー特典を獲得しました！";

        current.totalCards += 1;
        const badgeInfo = BADGES.find((b) => b.card === current.totalCards);
        if (badgeInfo) {
          current.badge = badgeInfo;
          result.newBadge = badgeInfo;
        }

        current.history.push({
          type: "reward_curry",
          timestamp: Date.now(),
          cardNumber: current.cardNumber,
        });
        current.history.push({
          type: "card_complete",
          timestamp: Date.now(),
          cardNumber: current.cardNumber,
          badge: badgeInfo?.name || null,
        });

        // Reset for next card
        current.points = 0;
        current.cardNumber += 1;
        current.drinkRewardUsed = false;
      }

      setNewStampIndex(current.points === 0 ? STAMPS_PER_CARD - 1 : current.points - 1);
      setTimeout(() => setNewStampIndex(-1), 1000);

      setData(current);
      await saveData(current);
      setScanResult(result);
      setShowScanner(false);
    },
    [data]
  );

  const handleUseDrinkReward = async () => {
    if (!data || data.points < DRINK_REWARD_AT || data.drinkRewardUsed) return;
    const updated = {
      ...data,
      drinkRewardUsed: true,
      history: [
        ...data.history,
        { type: "use_drink", timestamp: Date.now(), cardNumber: data.cardNumber },
      ],
    };
    setData(updated);
    await saveData(updated);
    setScanResult({
      success: true,
      message: "ドリンク特典を使用しました！\n店員にこの画面を見せてください ☕",
      newPoints: updated.points,
    });
  };

  const handleReset = async () => {
    const fresh = { ...DEFAULT_DATA };
    setData(fresh);
    await saveData(fresh);
  };

  if (!data) {
    return (
      <div
        style={{
          minHeight: "100vh",
          background: "#1a3a2a",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: "#c8a45e",
          fontFamily: "'Playfair Display', serif",
        }}
      >
        <link
          href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600;700&family=Noto+Serif+JP:wght@400;600;700&display=swap"
          rel="stylesheet"
        />
        読み込み中...
      </div>
    );
  }

  const currentBadge = data.badge || (data.totalCards >= 3 ? BADGES[2] : null);
  const drinkAvailable = data.points >= DRINK_REWARD_AT && !data.drinkRewardUsed;

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(170deg, #0f2318 0%, #1a3a2a 40%, #1f2f25 100%)",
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
          backgroundImage: `radial-gradient(circle at 30% 20%, rgba(200,164,94,0.05) 0%, transparent 50%),
            radial-gradient(circle at 70% 80%, rgba(200,164,94,0.03) 0%, transparent 40%)`,
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          position: "relative",
          zIndex: 1,
          maxWidth: 420,
          margin: "0 auto",
          padding: "20px 16px 40px",
          opacity: mounted ? 1 : 0,
          transform: mounted ? "translateY(0)" : "translateY(20px)",
          transition: "all 0.8s ease-out",
        }}
      >
        {/* ─── Header ─── */}
        <div style={{ textAlign: "center", marginBottom: 24 }}>
          <div
            style={{
              fontSize: 10,
              letterSpacing: 5,
              color: "#8a9a8a",
              textTransform: "uppercase",
              marginBottom: 6,
            }}
          >
            Digital Stamp Card
          </div>
          <h1
            style={{
              fontSize: 26,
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
              width: 50,
              height: 1,
              background: "linear-gradient(90deg, transparent, #c8a45e, transparent)",
              margin: "10px auto",
            }}
          />
          {currentBadge && (
            <div
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                background: `rgba(${currentBadge.name === "FRIEND" ? "92,184,92" : currentBadge.name === "AMBASSADOR" ? "200,164,94" : "224,122,95"},0.12)`,
                padding: "4px 14px",
                borderRadius: 20,
                border: `1px solid ${currentBadge.color}33`,
                marginTop: 6,
              }}
            >
              <span style={{ fontSize: 14 }}>{currentBadge.icon}</span>
              <span
                style={{
                  fontSize: 10,
                  color: currentBadge.color,
                  fontWeight: 700,
                  letterSpacing: 2,
                }}
              >
                {currentBadge.name}
              </span>
            </div>
          )}
        </div>

        {/* ─── Stamp Card ─── */}
        <div
          style={{
            background: "linear-gradient(145deg, rgba(245,240,230,0.07), rgba(245,240,230,0.02))",
            border: "1px solid rgba(200,164,94,0.15)",
            borderRadius: 16,
            padding: "24px 20px",
            marginBottom: 16,
            position: "relative",
            overflow: "hidden",
          }}
        >
          <IvyCorner position="topLeft" />
          <IvyCorner position="topRight" />
          <IvyCorner position="bottomLeft" />
          <IvyCorner position="bottomRight" />

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 20,
            }}
          >
            <div>
              <div style={{ fontSize: 11, color: "#8a9a8a", letterSpacing: 1 }}>
                CARD #{data.cardNumber}
              </div>
              <div
                style={{
                  fontSize: 20,
                  color: "#c8a45e",
                  fontWeight: 700,
                  fontFamily: "'Playfair Display', serif",
                }}
              >
                {data.points}
                <span style={{ fontSize: 13, color: "#8a9a8a", fontWeight: 400 }}>
                  {" "}
                  / {STAMPS_PER_CARD}
                </span>
              </div>
            </div>
            {data.totalCards > 0 && (
              <div
                style={{
                  fontSize: 10,
                  color: "#8a9a8a",
                  textAlign: "right",
                  lineHeight: 1.6,
                }}
              >
                累計 {data.totalCards} 枚完了
              </div>
            )}
          </div>

          {/* Stamp Grid */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(5, 1fr)",
              gap: 10,
              justifyItems: "center",
              marginBottom: 6,
            }}
          >
            {Array.from({ length: STAMPS_PER_CARD }).map((_, i) => (
              <StampMark
                key={i}
                index={i}
                filled={i < data.points}
                isNew={i === newStampIndex}
              />
            ))}
          </div>

          {/* Progress bar */}
          <div
            style={{
              marginTop: 18,
              height: 3,
              background: "rgba(200,164,94,0.1)",
              borderRadius: 2,
              overflow: "hidden",
            }}
          >
            <div
              style={{
                height: "100%",
                width: `${(data.points / STAMPS_PER_CARD) * 100}%`,
                background: "linear-gradient(90deg, #c8a45e, #e0c080)",
                borderRadius: 2,
                transition: "width 0.6s ease",
              }}
            />
          </div>
        </div>

        {/* ─── Rewards Section ─── */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 12,
            marginBottom: 16,
          }}
        >
          {/* Drink reward */}
          <div
            style={{
              background: "linear-gradient(145deg, rgba(245,240,230,0.06), rgba(245,240,230,0.02))",
              border: `1px solid ${
                drinkAvailable ? "rgba(200,164,94,0.4)" : "rgba(200,164,94,0.1)"
              }`,
              borderRadius: 12,
              padding: 16,
              textAlign: "center",
              position: "relative",
              overflow: "hidden",
            }}
          >
            <div style={{ fontSize: 28, marginBottom: 6 }}>☕</div>
            <div style={{ fontSize: 11, color: "#c8a45e", fontWeight: 600, marginBottom: 4 }}>
              ドリンク無料
            </div>
            <div style={{ fontSize: 9, color: "#8a9a8a", marginBottom: 10 }}>5スタンプ達成</div>
            {data.drinkRewardUsed ? (
              <div
                style={{
                  fontSize: 10,
                  color: "#5cb85c",
                  fontWeight: 600,
                  padding: "6px 0",
                  letterSpacing: 1,
                }}
              >
                ✓ 使用済み
              </div>
            ) : drinkAvailable ? (
              <button
                onClick={handleUseDrinkReward}
                style={{
                  background: "linear-gradient(135deg, #c8a45e, #a8843e)",
                  border: "none",
                  color: "#1a3a2a",
                  padding: "8px 16px",
                  borderRadius: 6,
                  fontSize: 10,
                  fontWeight: 700,
                  cursor: "pointer",
                  letterSpacing: 1,
                  animation: "pulse2 2s infinite",
                }}
              >
                使用する
              </button>
            ) : (
              <div style={{ fontSize: 10, color: "#5a6a5a", padding: "6px 0" }}>
                あと {Math.max(0, DRINK_REWARD_AT - data.points)} スタンプ
              </div>
            )}
          </div>

          {/* Curry reward */}
          <div
            style={{
              background: "linear-gradient(145deg, rgba(245,240,230,0.06), rgba(245,240,230,0.02))",
              border: "1px solid rgba(224,122,95,0.1)",
              borderRadius: 12,
              padding: 16,
              textAlign: "center",
            }}
          >
            <div style={{ fontSize: 28, marginBottom: 6 }}>🍛</div>
            <div style={{ fontSize: 11, color: "#e07a5f", fontWeight: 600, marginBottom: 4 }}>
              カレー無料
            </div>
            <div style={{ fontSize: 9, color: "#8a9a8a", marginBottom: 10 }}>10スタンプ達成</div>
            <div style={{ fontSize: 10, color: "#5a6a5a", padding: "6px 0" }}>
              あと {Math.max(0, STAMPS_PER_CARD - data.points)} スタンプ
            </div>
          </div>
        </div>

        {/* ─── Badges Collection ─── */}
        <div
          style={{
            background: "linear-gradient(145deg, rgba(245,240,230,0.05), rgba(245,240,230,0.01))",
            border: "1px solid rgba(200,164,94,0.1)",
            borderRadius: 12,
            padding: "16px 20px",
            marginBottom: 16,
          }}
        >
          <div
            style={{
              fontSize: 10,
              color: "#8a9a8a",
              letterSpacing: 2,
              marginBottom: 12,
              textTransform: "uppercase",
            }}
          >
            Badges
          </div>
          <div style={{ display: "flex", gap: 16, justifyContent: "center" }}>
            {BADGES.map((badge, i) => {
              const earned = data.totalCards >= badge.card;
              return (
                <div key={i} style={{ textAlign: "center" }}>
                  <div
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: "50%",
                      border: `2px solid ${earned ? badge.color : "rgba(200,164,94,0.1)"}`,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      fontSize: 22,
                      opacity: earned ? 1 : 0.25,
                      background: earned ? `${badge.color}15` : "transparent",
                      transition: "all 0.3s",
                      marginBottom: 4,
                    }}
                  >
                    {badge.icon}
                  </div>
                  <div
                    style={{
                      fontSize: 8,
                      color: earned ? badge.color : "#4a5a4a",
                      letterSpacing: 1,
                      fontWeight: 600,
                    }}
                  >
                    {badge.name}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* ─── Scan Button ─── */}
        <button
          onClick={() => setShowScanner(true)}
          style={{
            width: "100%",
            padding: "16px",
            background: "linear-gradient(135deg, #c8a45e, #b8943e)",
            border: "none",
            borderRadius: 12,
            color: "#1a3a2a",
            fontSize: 16,
            fontWeight: 700,
            cursor: "pointer",
            letterSpacing: 2,
            fontFamily: "'Noto Serif JP', serif",
            boxShadow: "0 4px 20px rgba(200,164,94,0.3)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            marginBottom: 16,
          }}
        >
          <span style={{ fontSize: 20 }}>📱</span>
          QRコードを読み取る
        </button>

        {/* ─── History toggle ─── */}
        <button
          onClick={() => setShowHistory(!showHistory)}
          style={{
            width: "100%",
            padding: "12px",
            background: "transparent",
            border: "1px solid rgba(200,164,94,0.15)",
            borderRadius: 10,
            color: "#8a9a8a",
            fontSize: 12,
            cursor: "pointer",
            letterSpacing: 1,
            fontFamily: "'Noto Serif JP', serif",
            marginBottom: 12,
          }}
        >
          {showHistory ? "▾ 履歴を閉じる" : "▸ 履歴を表示"}
        </button>

        {showHistory && (
          <div
            style={{
              background: "rgba(0,0,0,0.2)",
              borderRadius: 12,
              padding: 16,
              marginBottom: 16,
              maxHeight: 240,
              overflowY: "auto",
            }}
          >
            {data.history.length === 0 ? (
              <div style={{ color: "#5a6a5a", fontSize: 12, textAlign: "center" }}>
                まだ履歴がありません
              </div>
            ) : (
              [...data.history].reverse().map((item, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 10,
                    padding: "8px 0",
                    borderBottom:
                      i < data.history.length - 1 ? "1px solid rgba(200,164,94,0.06)" : "none",
                  }}
                >
                  <span style={{ fontSize: 14 }}>
                    {item.type === "stamp"
                      ? "🌿"
                      : item.type === "reward_drink"
                      ? "☕"
                      : item.type === "reward_curry"
                      ? "🍛"
                      : item.type === "use_drink"
                      ? "✓"
                      : item.type === "card_complete"
                      ? "🎉"
                      : "•"}
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 11, color: "#c8b89a" }}>
                      {item.type === "stamp"
                        ? "スタンプ獲得"
                        : item.type === "reward_drink"
                        ? "ドリンク特典獲得"
                        : item.type === "reward_curry"
                        ? "カレー特典獲得"
                        : item.type === "use_drink"
                        ? "ドリンク特典使用"
                        : item.type === "card_complete"
                        ? `カード#${item.cardNumber} 完了${item.badge ? ` — ${item.badge}` : ""}`
                        : item.type}
                    </div>
                    <div style={{ fontSize: 9, color: "#5a6a5a" }}>
                      {new Date(item.timestamp).toLocaleString("ja-JP")}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* ─── Debug Reset ─── */}
        <details style={{ marginTop: 8 }}>
          <summary
            style={{
              fontSize: 10,
              color: "#4a5a4a",
              cursor: "pointer",
              textAlign: "center",
              listStyle: "none",
              letterSpacing: 1,
            }}
          >
            ▸ デバッグ
          </summary>
          <div style={{ textAlign: "center", marginTop: 8 }}>
            <button
              onClick={handleReset}
              style={{
                background: "rgba(224,122,95,0.15)",
                border: "1px solid rgba(224,122,95,0.3)",
                color: "#e07a5f",
                padding: "8px 20px",
                borderRadius: 6,
                fontSize: 11,
                cursor: "pointer",
              }}
            >
              データリセット
            </button>
          </div>
        </details>

        {/* ─── Footer ─── */}
        <div
          style={{
            textAlign: "center",
            marginTop: 24,
            fontSize: 9,
            color: "#3a4a3a",
            letterSpacing: 1,
            lineHeight: 1.8,
          }}
        >
          ほんやら洞 DIGITAL STAMP CARD
          <br />
          PROTOTYPE v1.0
        </div>
      </div>

      {/* ─── Modals ─── */}
      {showScanner && (
        <ScannerModal
          onClose={() => setShowScanner(false)}
          onResult={handleScanResult}
        />
      )}
      {scanResult && (
        <ResultModal result={scanResult} onClose={() => setScanResult(null)} />
      )}

      <style>{`
        @keyframes stampPop {
          0% { transform: scale(0); opacity: 0; }
          60% { transform: scale(1.3); }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20% { transform: translateX(-8px); }
          40% { transform: translateX(8px); }
          60% { transform: translateX(-4px); }
          80% { transform: translateX(4px); }
        }
        @keyframes modalPop {
          0% { transform: scale(0.8); opacity: 0; }
          100% { transform: scale(1); opacity: 1; }
        }
        @keyframes scanLine {
          0%, 100% { top: 15%; }
          50% { top: 75%; }
        }
        @keyframes pulse2 {
          0%, 100% { box-shadow: 0 0 0 0 rgba(200,164,94,0.4); }
          50% { box-shadow: 0 0 0 6px rgba(200,164,94,0); }
        }
        * { -webkit-tap-highlight-color: transparent; }
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: rgba(200,164,94,0.2); border-radius: 2px; }
      `}</style>
    </div>
  );
}
