import { useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { Button, IconButton, Notice } from "./ui.tsx";
import { CloseButton, Surface } from "./surface.tsx";

/** Open the device camera only after a click. A photo uses the composer's ordinary file upload. */
export function Camera({ add }: { add: (files: File[]) => void }) {
  const tr = useT();
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const native = matchMedia("(pointer: coarse)").matches && "capture" in document.createElement("input");
  if (!native && !navigator.mediaDevices?.getUserMedia) return null;
  return <>
    <IconButton size="sm" label={tr("Take a photo")} tip={tr("Take a photo")} onClick={() => native ? input.current?.click() : setOpen(true)}>
      <I.camera />
    </IconButton>
    <input ref={input} hidden type="file" accept="image/*" capture="environment" onChange={(e) => {
      const file = e.target.files?.[0];
      if (file) add([file]);
      e.target.value = "";
    }} />
    {open && <Viewfinder close={() => setOpen(false)} add={add} />}
  </>;
}

function Viewfinder({ close, add }: { close: () => void; add: (files: File[]) => void }) {
  const tr = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    void navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment" } }).then((s) => {
      stream = s;
      if (closed || !video.current) return stop();
      video.current.srcObject = stream;
    }, () => setFailed(true));
    return () => { closed = true; stop(); };
  }, []);
  const capture = () => {
    const source = video.current;
    if (!source || !source.videoWidth || !ready) return;
    setReady(false);
    const canvas = document.createElement("canvas");
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return setFailed(true);
    ctx.drawImage(source, 0, 0);
    canvas.toBlob((blob) => {
      if (!video.current) return;
      if (!blob) return setFailed(true);
      add([new File([blob], "photo-" + Date.now() + ".jpg", { type: blob.type })]);
      close();
    }, "image/jpeg", 0.94);
  };
  return <Surface className="camera-dialog" onClose={close} onKeyDown={(e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); }
  }}>
    <h2>{tr("Take a photo")}</h2>
    {failed ? <Notice tone="danger">{tr("Camera unavailable. Check your camera permissions or attach a file.")}</Notice>
      : <video ref={video} playsInline muted autoPlay className="w-full max-h-[55vh] rounded-sm" onPlaying={() => setReady(true)} onError={() => setFailed(true)} />}
    <div className="dialog-bar">
      <CloseButton onClose={close} />
      <Button variant="primary" icon={<I.camera />} disabled={!ready || failed} onClick={capture}>{tr("Capture")}</Button>
    </div>
  </Surface>;
}
