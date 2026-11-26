// Development-only browser fixture. Not imported by the production entry point.
import React, { useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import SpeakerOverlay from "../src/media/SpeakerOverlay.jsx";
import "../src/styles.css";

function Harness() {
  const main = useRef(null), container = useRef(null);
  const [collapsed, setCollapsed] = useState(false), [time, setTime] = useState(0);
  const [media, setMedia] = useState({ pipStatus: "disabled" });
  window.setSyntheticMedia = setMedia;
  window.seekSynthetic = (t) => { main.current.currentTime = t; setTime(t); };
  return <><button onClick={() => setCollapsed((v) => !v)}>Collapse test</button>
    <div ref={container} style={{ position: "relative", width: "min(900px, 100%)", minHeight: 320, background: "#111" }}>
      <video ref={main} src={media.pipUrl} onTimeUpdate={() => setTime(main.current.currentTime)} style={{ width: "100%", aspectRatio: "16 / 9" }} muted />
      <SpeakerOverlay mainRef={main} containerRef={container} collapsed={collapsed} time={time} meetingId="synthetic" media={media} />
    </div></>;
}
createRoot(document.getElementById("root")).render(<Harness />);
