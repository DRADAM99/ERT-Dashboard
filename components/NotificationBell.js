"use client";

import React, { useState } from "react";
import { Bell } from "lucide-react";
import { useNotifications } from "@/app/context/NotificationContext";
import NotificationCenter from "./NotificationCenter";
import "@/app/v2.css";

export default function NotificationBell() {
  const { unreadCount } = useNotifications();
  const [isCenterOpen, setIsCenterOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className="v2-btn v2-btn-icon v2-notif-bell"
        aria-label={unreadCount > 0 ? `התראות, ${unreadCount} לא נקראו` : "התראות"}
        onClick={() => setIsCenterOpen(true)}
      >
        <Bell className="h-5 w-5" strokeWidth={2.1} />
        {unreadCount > 0 && (
          <span className="v2-notif-bell-badge" aria-hidden="true">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
      <NotificationCenter isOpen={isCenterOpen} onClose={() => setIsCenterOpen(false)} />
    </>
  );
}
