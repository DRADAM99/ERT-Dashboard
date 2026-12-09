"use client";

import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useNotifications } from '@/app/context/NotificationContext';

const translationMap = {
  created: 'נוצרה',
  replied: 'התקבלה תגובה',
  done: 'הושלמה',
  statuschange: 'שינוי סטטוס',
  newevent: 'אירוע חדש',
};

const getHebrewLabel = (key) => {
  return translationMap[key.toLowerCase()] || key;
};

const SettingsSection = ({ title, settings, onChange }) => (
  <div className="space-y-4 rounded-lg border p-4">
    <h3 className="font-medium">{title}</h3>
    <div className="space-y-3">
      {Object.entries(settings).map(([key, value]) => (
        <div key={key} className="flex flex-col gap-2 border-b pb-3 last:border-b-0 sm:flex-row sm:items-center sm:justify-between sm:border-none sm:pb-0">
          <Label htmlFor={`${title}-${key}`} className="font-medium">{getHebrewLabel(key)}</Label>
          <div className="flex items-center justify-end gap-4 self-end sm:self-auto">
            <div className="flex items-center gap-2">
              <Switch
                id={`${title}-${key}-enabled`}
                checked={value.enabled}
                onCheckedChange={(checked) => onChange(key, 'enabled', checked)}
                className="data-[state=checked]:bg-blue-600 data-[state=unchecked]:bg-gray-200"
              />
              <Label htmlFor={`${title}-${key}-enabled`}>פעיל</Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                id={`${title}-${key}-sound`}
                checked={value.sound}
                onCheckedChange={(checked) => onChange(key, 'sound', checked)}
                className="data-[state=checked]:bg-blue-600 data-[state=unchecked]:bg-gray-200"
              />
              <Label htmlFor={`${title}-${key}-sound`}>צליל</Label>
            </div>
          </div>
        </div>
      ))}
    </div>
  </div>
);

export default function NotificationSettings({ isOpen, onClose }) {
  const { settings, updateSettings } = useNotifications();
  const [localSettings, setLocalSettings] = useState(settings);

  useEffect(() => {
    setLocalSettings(settings);
  }, [settings]);

  const handleSettingChange = (category, subType, field, value) => {
    const normalizedSubType = subType.toLowerCase();
    const newSettings = {
      ...localSettings,
      [category]: {
        ...localSettings[category],
        [normalizedSubType]: {
          ...localSettings[category][normalizedSubType] || {},
          [field]: value,
        },
      },
    };
    setLocalSettings(newSettings);
  };

  const handleSave = () => {
    updateSettings(localSettings);
    onClose();
  };

  if (!localSettings) return null;

  return (
    <Dialog open={isOpen} onOpenChange={onClose}>
      <DialogContent className="overflow-hidden bg-white p-0 gap-0" dir="rtl">
        <DialogHeader className="shrink-0 border-b px-4 py-3.5 sm:px-5">
          <DialogTitle>הגדרות התראות</DialogTitle>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain space-y-4 p-4 sm:p-5">
          <SettingsSection 
            title="משימות" 
            settings={localSettings.tasks} 
            onChange={(subType, field, value) => handleSettingChange('tasks', subType, field, value)}
          />
          <SettingsSection 
            title="תושבים" 
            settings={localSettings.residents}
            onChange={(subType, field, value) => handleSettingChange('residents', subType, field, value)}
          />
          <SettingsSection 
            title="יומן אירועים" 
            settings={localSettings.events}
            onChange={(subType, field, value) => handleSettingChange('events', subType, field, value)}
          />
        </div>
        <DialogFooter className="shrink-0 flex-row justify-start gap-2 border-t bg-white px-4 py-3 sm:px-5">
          <Button className="flex-1 bg-green-600 hover:bg-green-700 text-white sm:flex-initial" onClick={handleSave}>שמור</Button>
          <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={onClose}>ביטול</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
