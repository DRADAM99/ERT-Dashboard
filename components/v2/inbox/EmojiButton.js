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
        <div
          className="z-[85] max-md:fixed max-md:inset-x-3 max-md:bottom-[calc(72px+env(safe-area-inset-bottom,0px))] max-md:mx-auto max-md:max-w-[360px] md:absolute md:bottom-full md:right-0 md:mb-2"
          dir="ltr"
        >
          <EmojiPicker
            onEmojiClick={(emojiData) => onPick(emojiData.emoji)}
            searchPlaceHolder="חיפוש"
            skinTonesDisabled
            width={typeof window !== "undefined" && window.innerWidth < 768 ? Math.min(340, window.innerWidth - 24) : 300}
            height={typeof window !== "undefined" && window.innerHeight < 760 ? 300 : 360}
            previewConfig={{ showPreview: false }}
          />
        </div>
      )}
    </div>
  );
}
