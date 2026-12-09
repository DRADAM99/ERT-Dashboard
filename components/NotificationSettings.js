"use client";

import React, { useEffect, useState } from "react";
import ModalFrame from "@/components/v2/ModalFrame";
import { useNotifications } from "@/app/context/NotificationContext";

const translationMap = {
  created: "נוצרה",
  replied: "התקבלה תגובה",
  done: "הושלמה",
  statuschange: "שינוי סטטוס",
  newevent: "אירוע חדש",
};

const SECTION_META = {
  tasks: { title: "משימות", hint: "התראות על יצירה, תגובות והשלמה" },
  residents: { title: "תושבים", hint: "התראות על שינויי סטטוס תושב" },
  events: { title: "יומן אירועים", hint: "התראות על אירועים חדשים ושינויי סטטוס" },
};

const getHebrewLabel = (key) => translationMap[key.toLowerCase()] || key;

function PreferenceSwitch({ id, checked, onChange, label }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      className={`v2-notif-switch-wrap${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
    >
      <span className={`v2-switch${checked ? " is-on" : ""}`} aria-hidden="true">
        <span className="v2-switch-thumb" />
      </span>
      <span className="v2-notif-switch-label">{label}</span>
    </button>
  );
}

function SettingsSection({ category, title, hint, settings, onChange }) {
  return (
    <section className="v2-notif-settings-section" aria-labelledby={`notif-settings-${category}`}>
      <div className="v2-notif-settings-section-head">
        <h4 id={`notif-settings-${category}`} className="v2-notif-settings-section-title">
          {title}
        </h4>
        {hint && <p className="v2-notif-settings-section-hint">{hint}</p>}
      </div>
      <div className="v2-notif-settings-rows">
        {Object.entries(settings || {}).map(([key, value]) => (
          <div key={key} className="v2-notif-settings-row">
            <span className="v2-notif-settings-row-label">{getHebrewLabel(key)}</span>
            <div className="v2-notif-settings-row-toggles">
              <PreferenceSwitch
                id={`${category}-${key}-enabled`}
                label={value?.enabled ? "פעיל" : "כבוי"}
                checked={Boolean(value?.enabled)}
                onChange={(checked) => onChange(key, "enabled", checked)}
              />
              <PreferenceSwitch
                id={`${category}-${key}-sound`}
                label={value?.sound ? "צליל" : "ללא צליל"}
                checked={Boolean(value?.sound)}
                onChange={(checked) => onChange(key, "sound", checked)}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export default function NotificationSettings({ isOpen, onClose }) {
  const { settings, updateSettings } = useNotifications();
  const [localSettings, setLocalSettings] = useState(settings);

  useEffect(() => {
    if (isOpen) setLocalSettings(settings);
  }, [settings, isOpen]);

  const handleSettingChange = (category, subType, field, value) => {
    const normalizedSubType = subType.toLowerCase();
    setLocalSettings((prev) => ({
      ...prev,
      [category]: {
        ...prev[category],
        [normalizedSubType]: {
          ...(prev[category]?.[normalizedSubType] || {}),
          [field]: value,
        },
      },
    }));
  };

  const handleSave = () => {
    updateSettings(localSettings);
    onClose();
  };

  if (!localSettings) return null;

  return (
    <ModalFrame
      open={isOpen}
      onClose={onClose}
      size="md"
      zIndexClass="z-[80]"
      title="הגדרות התראות"
      subtitle="בחרו אילו התראות יופיעו ויושמעו"
      footer={
        <>
          <button type="button" className="v2-btn v2-btn-primary flex-1 sm:flex-initial" onClick={handleSave}>
            שמירה
          </button>
          <button type="button" className="v2-btn flex-1 sm:flex-initial" onClick={onClose}>
            ביטול
          </button>
        </>
      }
    >
      <div className="v2-notif-settings">
        {(["tasks", "residents", "events"]).map((category) => {
          const meta = SECTION_META[category];
          return (
            <SettingsSection
              key={category}
              category={category}
              title={meta.title}
              hint={meta.hint}
              settings={localSettings[category]}
              onChange={(subType, field, value) => handleSettingChange(category, subType, field, value)}
            />
          );
        })}
      </div>
    </ModalFrame>
  );
}
