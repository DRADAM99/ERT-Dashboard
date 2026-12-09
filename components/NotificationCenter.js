"use client";

import React, { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, ClipboardList, Settings, Trash2, Users } from "lucide-react";
import ModalFrame from "@/components/v2/ModalFrame";
import { useNotifications } from "@/app/context/NotificationContext";
import { getSafeNotificationHref } from "@/lib/notifications";
import NotificationSettings from "./NotificationSettings";

const TABS = [
  { id: "all", label: "הכל" },
  { id: "event", label: "יומן אירועים" },
  { id: "resident", label: "תושבים" },
  { id: "task", label: "משימות" },
];

const TYPE_META = {
  task: {
    label: "משימה",
    Icon: ClipboardList,
    tone: "task",
  },
  resident: {
    label: "תושב",
    Icon: Users,
    tone: "resident",
  },
  event: {
    label: "אירוע",
    Icon: Bell,
    tone: "event",
  },
};

function formatNotificationTime(timestamp) {
  try {
    const date = timestamp?.toDate?.() || (timestamp ? new Date(timestamp) : null);
    if (!date || Number.isNaN(date.getTime())) return "";
    return date.toLocaleString("he-IL", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function NotificationItem({ notification, onActivate, onDelete }) {
  const meta = TYPE_META[notification.type] || {
    label: "התראה",
    Icon: Bell,
    tone: "default",
  };
  const Icon = meta.Icon;
  const href = getSafeNotificationHref(notification.link);
  const unread = !notification.read;
  const timeLabel = formatNotificationTime(notification.timestamp);

  return (
    <article
      className={`v2-notif-item tone-${meta.tone}${unread ? " is-unread" : ""}`}
    >
      <button
        type="button"
        className="v2-notif-item-main"
        onClick={() => onActivate(notification)}
        aria-label={href ? `מעבר להתראה: ${notification.message}` : notification.message}
      >
        <span className={`v2-notif-item-icon tone-${meta.tone}`} aria-hidden="true">
          <Icon className="h-4 w-4" strokeWidth={2.25} />
        </span>
        <span className="v2-notif-item-body">
          <span className="v2-notif-item-top">
            <span className="v2-notif-item-type">{meta.label}</span>
            {unread && <span className="v2-task-unread" aria-label="לא נקרא" />}
          </span>
          <span className="v2-notif-item-message">{notification.message}</span>
          {timeLabel && <span className="v2-notif-item-time">{timeLabel}</span>}
        </span>
      </button>
      <button
        type="button"
        className="v2-btn v2-btn-icon v2-notif-item-clear"
        aria-label="מחיקת התראה"
        onClick={() => onDelete(notification.id)}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </article>
  );
}

export default function NotificationCenter({ isOpen, onClose }) {
  const router = useRouter();
  const { notifications, markAsRead, settings, deleteNotification, deleteAllNotifications } = useNotifications();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState("all");

  const handleActivate = (notification) => {
    const href = getSafeNotificationHref(notification.link);
    if (href) {
      router.push(href);
      onClose();
    }
    if (!notification.read) {
      markAsRead(notification.id);
    }
  };

  const filteredAndSortedNotifications = useMemo(() => {
    return [...notifications]
      .filter((n) => activeTab === "all" || n.type === activeTab)
      .sort((a, b) => (b.timestamp?.toDate?.() || 0) - (a.timestamp?.toDate?.() || 0));
  }, [notifications, activeTab]);

  const unreadInView = filteredAndSortedNotifications.filter((n) => !n.read).length;

  return (
    <>
      <ModalFrame
        open={isOpen}
        onClose={onClose}
        size="md"
        title="מרכז ההתראות"
        subtitle={
          unreadInView > 0
            ? `${unreadInView} לא נקראו${activeTab === "all" ? "" : " בקטגוריה זו"}`
            : "אין התראות חדשות"
        }
        headerActions={
          <>
            {notifications.length > 0 && (
              <button
                type="button"
                className="v2-btn v2-btn-sm"
                onClick={deleteAllNotifications}
              >
                נקה הכל
              </button>
            )}
            <button
              type="button"
              className="v2-btn v2-btn-icon"
              aria-label="הגדרות התראות"
              disabled={!settings}
              onClick={() => setIsSettingsOpen(true)}
            >
              <Settings className="h-4 w-4" />
            </button>
          </>
        }
        bodyClassName="v2-notif-center-body"
      >
        <div className="v2-seg v2-notif-tabs" role="tablist" aria-label="סינון התראות">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              className={activeTab === tab.id ? "on" : undefined}
              onClick={() => setActiveTab(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="v2-notif-list" role="list">
          {filteredAndSortedNotifications.length > 0 ? (
            filteredAndSortedNotifications.map((n) => (
              <NotificationItem
                key={n.id}
                notification={n}
                onActivate={handleActivate}
                onDelete={deleteNotification}
              />
            ))
          ) : (
            <div className="v2-notif-empty">
              <Bell className="h-8 w-8 text-[var(--v2-muted,#5f7384)]" aria-hidden="true" />
              <p>אין התראות בקטגוריה זו</p>
            </div>
          )}
        </div>
      </ModalFrame>

      {settings && (
        <NotificationSettings
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
    </>
  );
}
