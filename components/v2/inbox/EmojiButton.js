"use client";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

const EmojiPicker = dynamic(() => import("emoji-picker-react"), { ssr: false });

export default function EmojiButton({ onPick, disabled = false }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onClickOutside = (event) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        className="grid h-9 w-9 place-items-center rounded-full text-lg text-stone-500 hover:bg-stone-100"
        title="אימוג'י"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
      >
        🙂
      </button>
      {open && (
        <div className="absolute bottom-full right-0 z-30 mb-2" dir="ltr">
          <EmojiPicker
            onEmojiClick={(emojiData) => onPick(emojiData.emoji)}
            searchPlaceHolder="חיפוש"
            skinTonesDisabled
            width={300}
            height={380}
            previewConfig={{ showPreview: false }}
          />
        </div>
      )}
    </div>
  );
}
