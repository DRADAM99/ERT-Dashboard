import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { ChevronDown, ChevronRight, Edit2, UserPlus, MessageSquare, ArrowUpDown, X, Phone, MessageCircle, RefreshCw } from 'lucide-react';
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { doc, updateDoc, arrayUnion, serverTimestamp, collection, setDoc, query, where, getDocs, getDoc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { getFunctions, httpsCallable } from "firebase/functions";
import { notifyUsersInDepartment } from "@/lib/notifications";
import { toast } from "@/components/ui/use-toast";
import { phoneHref as buildPhoneHref, whatsAppHref as buildWhatsAppHref } from "@/lib/residents";
import {
  HOUSEHOLD_COLLECTION,
  canResidentAct,
  classicPersonMatches,
  classicSearchMatches,
  classicStrictFiltersMatch,
  familyPeopleCount,
  filtersAreActive,
  groupedCountLabel,
  groupIntoFamilies,
  isHouseholdOnly,
  searchMatchedIds,
  searchQueryActive,
  visibleFamilies,
} from "@/lib/familyGrouping";

// Task categories for resident assignments - using the same categories as the main page
const RESIDENT_TASK_CATEGORIES = ["לוגיסטיקה", "אוכלוסיה", "רפואה", "חוסן", 'חמ"ל', "אחר"];
const STATUS_FILTER_OPTIONS = ["זקוקים לסיוע", "לא בטוח", "פצוע", "כולם בסדר", "ללא סטטוס"];
const RESIDENT_PREFERENCES_FIELD = "residentsManagement";

const debounce = (func, delay) => {
  let timeoutId;
  return (...args) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => func(...args), delay);
  };
};

function ResidentsManagement({ residents, tasks = [], statusColorMap = {}, statusKey = 'סטטוס', currentUser, alias, users = [], viewMode = 'full', isAdmin = false }) {
  const [expandedRows, setExpandedRows] = useState({});
  const [editingStatus, setEditingStatus] = useState(null);
  const [newStatus, setNewStatus] = useState('');
  const [showAssignDialog, setShowAssignDialog] = useState(null);
  const [assignTaskData, setAssignTaskData] = useState({
    title: '',
    category: RESIDENT_TASK_CATEGORIES[0],
    priority: 'רגיל'
  });
  const [newComment, setNewComment] = useState('');
  const [commentingResident, setCommentingResident] = useState(null);

  // New states for filtering and sorting
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedStatusFilters, setSelectedStatusFilters] = useState([]);
  const [sortBy, setSortBy] = useState("syncedAt"); // 'syncedAt' or 'status'
  const [sortDirection, setSortDirection] = useState("desc"); // 'asc' or 'desc'
  const [advancedFilters, setAdvancedFilters] = useState([]); // e.g., [{field: 'שכונה', value: 'נופים'}]
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [statusPopoverOpen, setStatusPopoverOpen] = useState(false);
  const [currentAdvancedFilter, setCurrentAdvancedFilter] = useState({ field: '', value: '' });
  const [isSyncing, setIsSyncing] = useState(false);
  const [groupByFamily, setGroupByFamily] = useState(true);
  const [householdMembers, setHouseholdMembers] = useState([]);
  const preferencesLoadedRef = useRef(false);
  const preservedPrefsRef = useRef({ searchTerm: '', sortByName: false });

  const handleManualSync = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      const functions = getFunctions();
      const syncFn = httpsCallable(functions, "syncResidentsManual");
      const result = await syncFn({});
      toast({
        title: "סנכרון הושלם",
        description: `${result.data.count} תושבים עודכנו בהצלחה`,
        variant: "success",
      });
    } catch (err) {
      toast({
        title: "שגיאת סנכרון",
        description: err.message || "הסנכרון נכשל",
        variant: "destructive",
      });
    } finally {
      setIsSyncing(false);
    }
  };

  // Helper to get color for a status
  const getStatusColor = (status) => {
    const colorMap = {
      'כולם בסדר': 'bg-[#10B981]',
      'זקוקים לסיוע': 'bg-[#EF4444]',
      'לא בטוח': 'bg-[#F59E0B]',
      'פצוע': 'bg-[#8B5CF6]',
      'חדש': 'bg-[#3B82F6]',
      'בטיפול': 'bg-[#F59E0B]',
      'הושלם': 'bg-[#10B981]',
      'ללא סטטוס': 'bg-[#9CA3AF]',
      ...statusColorMap
    };
    // Handle blank/empty status
    if (!status || status.trim() === '') {
      return 'bg-[#9CA3AF]';
    }
    return colorMap[status] || 'bg-[#9CA3AF]';
  };

  // Helper to get task summary for a resident
  const getResidentTaskSummary = (residentId) => {
    const residentTasks = tasks.filter(t => t.residentId === residentId);
    if (residentTasks.length === 0) return null;

    const summary = {
      pending: residentTasks.filter(t => !t.done && (t.status === 'מחכה' || !t.status)).length,
      inProgress: residentTasks.filter(t => !t.done && t.status === 'בטיפול').length,
      completed: residentTasks.filter(t => t.done || t.status === 'טופל').length,
      hasUnreadReplies: residentTasks.some(t => t.replies?.some(r => !r.isRead && r.userId !== currentUser?.uid)),
      total: residentTasks.length
    };
    return summary;
  };

  // Helper to format cell values for display
  const formatCellValue = (value, fieldName = '') => {
    if (value === null || value === undefined) {
      return '';
    }
    
    // Handle Date objects
    if (value instanceof Date) {
      return value.toLocaleString('he-IL');
    }
    
    // Handle Firestore Timestamp objects
    if (value && typeof value === 'object' && value.seconds) {
      const date = new Date(value.seconds * 1000);
      return date.toLocaleString('he-IL');
    }
    
    // Special formatting for specific fields
    if (fieldName === 'תאריך לידה' && typeof value === 'string') {
      // Try to format date strings
      try {
        const date = new Date(value);
        if (!isNaN(date.getTime())) {
          return date.toLocaleDateString('he-IL');
        }
      } catch (e) {
        // If date parsing fails, return as-is
      }
    }
    
    // Handle other objects (convert to string)
    if (typeof value === 'object') {
      return JSON.stringify(value);
    }
    
    // Return string values as-is
    return String(value);
  };

  // Simple field mapping to handle Google Sheet field name variations
  const getFieldValue = (row, fieldName) => {
    // Map expected field names to actual Google Sheet field names
    const fieldMap = {
      'שם משפחה': row['*שם משפחה'] || row['שם משפחה'] || '',
      'שם פרטי': row['*שם פרטי'] || row['שם פרטי'] || '',
      'טלפון': row['*טלפון נייד'] || row['טלפון נייד'] || row['טלפון'] || '',
      'שכונה': row['שכונה'] || '',
      'סטטוס': row['סטטוס'] || '',
      'מספר בית': row['מספר בית'] || '',
      'הורה/ילד': row['הורה/ילד'] || '',
      'מסגרת': row['מסגרת'] || '',
      'מקום מסגרת': row['מקום מסגרת'] || '',
      'תאריך לידה': row['*תאריך לידה'] || row['תאריך לידה'] || '',
      'סטטוס מגורים': row['סטטוס מגורים'] || ''
    };
    
    return fieldMap[fieldName] || row[fieldName] || '';
  };

  const getPhoneHref = (phoneValue) => buildPhoneHref(phoneValue);
  const getWhatsAppHref = (phoneValue) => buildWhatsAppHref(phoneValue);

  const ADVANCED_FILTER_FIELDS = ['שכונה', 'הורה/ילד', 'סטטוס מגורים'];

  const sanitizeResidentPreferences = (rawPreferences = {}) => {
    const preferences = rawPreferences || {};
    const selectedStatusFilters = Array.isArray(preferences.selectedStatusFilters)
      ? preferences.selectedStatusFilters.filter(status => STATUS_FILTER_OPTIONS.includes(status))
      : [];

    const advancedFilters = Array.isArray(preferences.advancedFilters)
      ? preferences.advancedFilters.filter(filter =>
          filter &&
          ADVANCED_FILTER_FIELDS.includes(filter.field) &&
          typeof filter.value === 'string' &&
          filter.value.trim()
        )
      : [];

    return {
      selectedStatusFilters,
      advancedFilters,
      sortBy: preferences.sortBy === 'status' ? 'status' : 'syncedAt',
      sortDirection: preferences.sortDirection === 'asc' ? 'asc' : 'desc',
      groupByFamily: preferences.groupByFamily !== false,
      searchTerm: typeof preferences.searchTerm === 'string' ? preferences.searchTerm : '',
      sortByName: preferences.sortBy === 'name'
    };
  };

  const debouncedSaveResidentPreferences = useCallback(debounce((userId, preferences) => {
    const prefRef = doc(db, "userPreferences", userId);
    setDoc(prefRef, { [RESIDENT_PREFERENCES_FIELD]: preferences }, { merge: true }).catch(error => {
      console.error("Error saving resident preferences:", error);
    });
  }, 1200), []);

  useEffect(() => {
    preferencesLoadedRef.current = false;
    setSelectedStatusFilters([]);
    setAdvancedFilters([]);
    setSortBy("syncedAt");
    setSortDirection("desc");
    setGroupByFamily(true);

    if (!currentUser?.uid) {
      preferencesLoadedRef.current = true;
      return;
    }

    let isCancelled = false;
    const prefRef = doc(db, "userPreferences", currentUser.uid);

    getDoc(prefRef).then(docSnap => {
      if (!docSnap.exists() || isCancelled) return;

      const savedPreferences = sanitizeResidentPreferences(docSnap.data()?.[RESIDENT_PREFERENCES_FIELD]);
      setSelectedStatusFilters(savedPreferences.selectedStatusFilters);
      setAdvancedFilters(savedPreferences.advancedFilters);
      setSortBy(savedPreferences.sortBy);
      setSortDirection(savedPreferences.sortDirection);
      setGroupByFamily(savedPreferences.groupByFamily !== false);
      preservedPrefsRef.current = {
        searchTerm: savedPreferences.searchTerm || '',
        sortByName: Boolean(savedPreferences.sortByName)
      };
    }).catch(error => {
      console.error("Error loading resident preferences:", error);
    }).finally(() => {
      if (!isCancelled) {
        preferencesLoadedRef.current = true;
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [currentUser?.uid]);

  useEffect(() => {
    if (!currentUser?.uid || !preferencesLoadedRef.current) return;

    debouncedSaveResidentPreferences(currentUser.uid, {
      selectedStatusFilters,
      advancedFilters,
      sortBy,
      sortDirection: sortDirection,
      groupByFamily,
      searchTerm: preservedPrefsRef.current.searchTerm,
      ...(preservedPrefsRef.current.sortByName && sortBy !== 'status' ? { sortBy: 'name' } : {})
    });
  }, [currentUser?.uid, selectedStatusFilters, advancedFilters, sortBy, sortDirection, groupByFamily, debouncedSaveResidentPreferences]);

  useEffect(() => {
    if (!currentUser?.uid) {
      setHouseholdMembers([]);
      return undefined;
    }
    const unsubscribe = onSnapshot(
      collection(db, HOUSEHOLD_COLLECTION),
      (snapshot) => {
        setHouseholdMembers(snapshot.docs.map((entry) => ({ id: entry.id, householdOnly: true, ...entry.data() })));
      },
      () => setHouseholdMembers([])
    );
    return () => unsubscribe();
  }, [currentUser?.uid]);

  const statusFilterLabel = useMemo(() => {
    if (selectedStatusFilters.length === 0) return "כל הסטטוסים";
    if (selectedStatusFilters.length === 1) return selectedStatusFilters[0];
    return `${selectedStatusFilters.length} סטטוסים`;
  }, [selectedStatusFilters]);

  const toggleStatusFilter = (status) => {
    setSelectedStatusFilters(prev =>
      prev.includes(status)
        ? prev.filter(item => item !== status)
        : [...prev, status]
    );
  };

  const advancedFilterOptions = useMemo(() => {
    const options = {};
    ADVANCED_FILTER_FIELDS.forEach(field => {
      const values = new Set([...residents, ...householdMembers].map(r => getFieldValue(r, field)).filter(Boolean));
      options[field] = [...values];
    });
    return options;
  }, [residents, householdMembers]);

  const classicMatchOptions = useMemo(() => ({
    searchQuery,
    selectedStatusFilters,
    advancedFilters,
    getValue: getFieldValue,
    statusKey,
  }), [searchQuery, selectedStatusFilters, advancedFilters, statusKey]);

  const personMatches = (row) => classicPersonMatches(row, classicMatchOptions);
  const strictMatch = (row) => classicStrictFiltersMatch(row, classicMatchOptions);
  const searchMatch = (row) => classicSearchMatches(row, classicMatchOptions);
  const filtersActive = filtersAreActive({ searchQuery, selectedStatusFilters, advancedFilters });
  const searchActive = searchQueryActive({ searchQuery });
  const familyPool = useMemo(
    () => [...residents, ...householdMembers],
    [residents, householdMembers]
  );
  // Yellow highlight only for search-text hits — never for status/advanced filters.
  const matchedIds = useMemo(
    () => searchMatchedIds(familyPool, searchMatch, { searchActive }),
    [familyPool, searchQuery, searchActive, statusKey]
  );

  const filteredAndSortedResidents = useMemo(() => {
    let filtered = [...residents];

    // 1. Search filter (first name or last name)
    if (searchQuery) {
      const lowercasedQuery = searchQuery.toLowerCase();
      filtered = filtered.filter(r =>
        getFieldValue(r, 'שם פרטי').toLowerCase().includes(lowercasedQuery) ||
        getFieldValue(r, 'שם משפחה').toLowerCase().includes(lowercasedQuery)
      );
    }

    // 2. Status filter
    if (selectedStatusFilters.length > 0) {
      filtered = filtered.filter(r => {
        const residentStatus = getFieldValue(r, 'סטטוס') || '';
        return selectedStatusFilters.some(status =>
          status === 'ללא סטטוס' ? !residentStatus : residentStatus === status
        );
      });
    }

    // 3. Advanced filters
    advancedFilters.forEach(filter => {
      filtered = filtered.filter(r => getFieldValue(r, filter.field) === filter.value);
    });

    // 4. Sorting
    const statusPriority = {
      'פצוע': 1,
      'זקוקים לסיוע': 2,
      'לא בטוח': 3,
      'כולם בסדר': 4,
      '': 5, // for ללא סטטוס
    };

    filtered.sort((a, b) => {
      if (sortBy === 'status') {
        const statusA = getFieldValue(a, 'סטטוס');
        const statusB = getFieldValue(b, 'סטטוס');
        const priorityA = statusPriority[statusA] ?? (statusA === '' ? 5 : 99);
        const priorityB = statusPriority[statusB] ?? (statusB === '' ? 5 : 99);
        
        if (priorityA !== priorityB) {
          return sortDirection === 'asc' ? priorityA - priorityB : priorityB - priorityA;
        }
      }

      // Default/secondary sort by time (using syncedAt as זמן תגובה)
      const dateA = a.syncedAt?.seconds || a.createdAt?.seconds || 0;
      const dateB = b.syncedAt?.seconds || b.createdAt?.seconds || 0;
      return sortDirection === 'asc' ? dateA - dateB : dateB - dateA;
    });

    return filtered;
  }, [residents, searchQuery, selectedStatusFilters, advancedFilters, sortBy, sortDirection]);

  const families = useMemo(() => {
    if (!groupByFamily) return [];
    return visibleFamilies(
      familyPool,
      { strictMatch, searchMatch, searchActive },
      { sortDirection }
    );
  }, [groupByFamily, familyPool, searchQuery, selectedStatusFilters, advancedFilters, sortDirection, statusKey, searchActive]);

  const allFamilies = useMemo(
    () => (groupByFamily ? groupIntoFamilies(familyPool) : []),
    [groupByFamily, familyPool]
  );

  const memberMatched = (row) => searchActive && matchedIds.has(row.id);


  const handleAddAdvancedFilter = () => {
    if (currentAdvancedFilter.field && currentAdvancedFilter.value) {
      if (!advancedFilters.some(f => f.field === currentAdvancedFilter.field && f.value === currentAdvancedFilter.value)) {
        setAdvancedFilters(prev => [...prev, currentAdvancedFilter]);
      }
      setCurrentAdvancedFilter({ field: '', value: '' });
      setPopoverOpen(false);
    }
  };

  const handleRemoveAdvancedFilter = (filterToRemove) => {
    setAdvancedFilters(prev => prev.filter(f => !(f.field === filterToRemove.field && f.value === filterToRemove.value)));
  };

  const renderStatusFilterControl = (triggerClassName = "w-full") => (
    <Popover open={statusPopoverOpen} onOpenChange={setStatusPopoverOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" className={`bg-white justify-between text-right min-w-0 max-w-full shrink overflow-hidden ${triggerClassName}`}>
          <span className="truncate">{statusFilterLabel}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64" align="end" dir="rtl">
        <div className="space-y-3">
          <div>
            <h4 className="font-medium leading-none">סינון לפי סטטוס</h4>
            <p className="text-sm text-muted-foreground mt-1">ניתן לבחור כמה סטטוסים יחד.</p>
          </div>
          <div className="space-y-2">
            {STATUS_FILTER_OPTIONS.map(status => (
              <label key={status} className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-gray-50 cursor-pointer">
                <Checkbox
                  checked={selectedStatusFilters.includes(status)}
                  onCheckedChange={() => toggleStatusFilter(status)}
                />
                <span className="text-sm">{status}</span>
              </label>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="w-full"
            onClick={() => setSelectedStatusFilters([])}
            disabled={selectedStatusFilters.length === 0}
          >
            כל הסטטוסים
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );

  const renderFamilyHeader = (family) => (
    <div className="rounded-md border border-slate-200 bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-800">
      <span>{family.mainLastName}</span>
      <span className="mr-2 font-normal text-slate-500">{family.members.length} בני משפחה</span>
    </div>
  );

  const renderGroupedMobileCards = () => (
    families.map((family) => (
      family.singleton ? renderMobileResidentCard(family.members[0], 0) : (
        <div key={family.key} className="space-y-2">
          {renderFamilyHeader(family)}
          {family.members.map((row, idx) => renderMobileResidentCard(row, idx))}
        </div>
      )
    ))
  );

  const renderMobileResidentCard = (row, idx) => {
    const status = getFieldValue(row, statusKey) || '';
    const colorClass = getStatusColor(status);
    const rowId = row.id || `row-${idx}`;
    const isExpanded = expandedRows[rowId];
    const phoneValue = getFieldValue(row, 'טלפון');
    const phoneHref = getPhoneHref(phoneValue);
    const whatsappHref = getWhatsAppHref(phoneValue);
    const taskSummary = canResidentAct(row) ? getResidentTaskSummary(row.id) : null;
    const canAct = canResidentAct(row);

    return (
      <div key={rowId} className={`rounded-lg border bg-white shadow-md overflow-hidden ${memberMatched(row) ? 'ring-2 ring-amber-300 bg-amber-50' : ''} ${isHouseholdOnly(row) ? 'opacity-90' : ''}`}>
        <div className="p-3">
          <div className="flex items-start gap-3">
            <div className="relative flex flex-col items-center gap-1.5 pt-0.5">
              <span className={`inline-block w-2.5 h-9 rounded-full shadow-sm ${colorClass}`} title={`סטטוס: ${status || 'ללא'}`}></span>
              {(taskSummary?.hasUnreadReplies || row.hasNewComment || row.hasNewReply) && (
                <div className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-600 border-2 border-white animate-pulse z-10" title="יש תגובה או הערה חדשה!" />
              )}
              {taskSummary && (
                <div className="flex flex-col gap-1">
                  {taskSummary.pending > 0 && <div className="w-2 h-2 rounded-full bg-red-500 shadow-sm" title={`${taskSummary.pending} משימות מחכות`} />}
                  {taskSummary.inProgress > 0 && <div className="w-2 h-2 rounded-full bg-orange-500 shadow-sm" title={`${taskSummary.inProgress} משימות בטיפול`} />}
                  {taskSummary.completed > 0 && <div className="w-2 h-2 rounded-full bg-green-500 shadow-sm" title={`${taskSummary.completed} משימות טופלו`} />}
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-gray-900 truncate">
                    {`${getFieldValue(row, 'שם פרטי')} ${getFieldValue(row, 'שם משפחה')}`.trim() || 'ללא שם'}
                  </div>
                  <div className="text-sm text-gray-600 truncate">
                    <span className="font-semibold">סטטוס:</span> {status || 'ללא סטטוס'}
                  </div>
                  {getFieldValue(row, 'שכונה') && (
                    <div className="text-xs text-gray-500 truncate mt-0.5">
                      <span className="font-semibold">שכונה:</span> {getFieldValue(row, 'שכונה')}
                    </div>
                  )}
                </div>
                {canAct && (
                <button
                  onClick={() => toggleRowExpansion(rowId)}
                  className="hover:bg-gray-100 rounded p-1 flex-shrink-0"
                  aria-label={isExpanded ? 'סגור פרטים' : 'פתח פרטים'}
                >
                  {isExpanded ? (
                    <ChevronDown className="h-4 w-4 text-gray-500" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-gray-500" />
                  )}
                </button>
                )}
              </div>

              {taskSummary && (taskSummary.pending > 0 || taskSummary.inProgress > 0) && (
                <div className="flex gap-1 mt-1.5 flex-wrap">
                  {taskSummary.pending > 0 && (
                    <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded border border-red-200">
                      {taskSummary.pending} מחכות
                    </span>
                  )}
                  {taskSummary.inProgress > 0 && (
                    <span className="text-[10px] bg-orange-100 text-orange-700 px-1.5 py-0.5 rounded border border-orange-200">
                      {taskSummary.inProgress} בטיפול
                    </span>
                  )}
                </div>
              )}

              {canAct && (
              <div className="mt-3 flex items-center justify-center gap-2.5 flex-wrap">
                {currentUser && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingStatus(rowId);
                      setNewStatus(status || 'NO_STATUS');
                      if (!isExpanded) toggleRowExpansion(rowId);
                    }}
                    className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-amber-300 bg-amber-100 text-amber-700 hover:bg-amber-200"
                    title="ערוך סטטוס"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                )}

                {phoneHref ? (
                  <a href={phoneHref} className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-sky-300 bg-sky-100 text-sky-700 hover:bg-sky-200" title={`התקשר ל-${phoneValue}`}>
                    <Phone className="h-4 w-4" />
                  </a>
                ) : (
                  <span className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-sky-200 bg-sky-50 text-sky-300">
                    <Phone className="h-4 w-4" />
                  </span>
                )}

                {whatsappHref ? (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-green-600 bg-green-600 text-white hover:bg-green-700"
                    title={`WhatsApp ל-${phoneValue}`}
                  >
                    <MessageCircle className="h-4 w-4" />
                  </a>
                ) : (
                  <span className="inline-flex items-center justify-center h-9 w-9 rounded-md border border-green-200 bg-green-100 text-green-300">
                    <MessageCircle className="h-4 w-4" />
                  </span>
                )}

                <Button
                  size="sm"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowAssignDialog(row);
                  }}
                  className={`text-xs h-9 px-3 border ${row.assignedTasks && row.assignedTasks.length > 0 ? 'bg-indigo-200 border-indigo-300 text-indigo-800 hover:bg-indigo-300' : 'bg-indigo-100 border-indigo-300 text-indigo-700 hover:bg-indigo-200'}`}
                >
                  <UserPlus className="h-3 w-3 ml-1" />
                  {row.assignedTasks && row.assignedTasks.length > 0 ? `${row.assignedTasks.length} משימות` : 'הקצה'}
                </Button>
              </div>
              )}
            </div>
          </div>
        </div>

        {canAct && isExpanded && (
          <div className="border-t bg-gray-50 p-3">
            {renderExpandedResidentContent(row, rowId, true)}
          </div>
        )}
      </div>
    );
  };

  const renderExpandedResidentContent = (row, rowId, useCardSpacing = false) => (
    <div className={`space-y-4 ${useCardSpacing ? 'text-sm' : ''}`}>
      {(editingStatus === rowId) && (
        <div className="rounded-md border bg-white p-3">
          <div className="mb-2 text-sm font-semibold text-gray-800">עדכון סטטוס</div>
          <div className="flex items-center gap-2 flex-wrap">
            <Select value={newStatus} onValueChange={setNewStatus} dir="rtl">
              <SelectTrigger className="w-36 bg-white border-gray-300 focus:border-blue-500 focus:ring-blue-500 text-right">
                <SelectValue placeholder="בחר סטטוס" />
              </SelectTrigger>
              <SelectContent className="bg-white border border-gray-200 shadow-lg text-right">
                <SelectItem value="NO_STATUS">ללא סטטוס</SelectItem>
                <SelectItem value="כולם בסדר">כולם בסדר</SelectItem>
                <SelectItem value="זקוקים לסיוע">זקוקים לסיוע</SelectItem>
                <SelectItem value="לא בטוח">לא בטוח</SelectItem>
                <SelectItem value="פצוע">פצוע</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              onClick={() => handleStatusChange(row.id, getFieldValue(row, statusKey) || '', newStatus)}
              disabled={newStatus === undefined}
            >
              שמור
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setEditingStatus(null);
                setNewStatus('');
              }}
            >
              ביטול
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {extendedFields.map((fieldInfo) => (
          <div key={fieldInfo.field} className="rounded-md border bg-white p-2.5">
            <span className="font-bold text-gray-900">{fieldInfo.field}:</span>{' '}
            <span className="text-gray-700">{formatCellValue(getFieldValue(row, fieldInfo.field), fieldInfo.field) || '-'}</span>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t pt-4">
        <div className="rounded-md border bg-white p-2.5">
          <span className="font-bold text-gray-900">Event ID:</span>{' '}
          <span className="text-gray-700">{formatCellValue(row['event_id']) || '-'}</span>
        </div>
        <div className="rounded-md border bg-white p-2.5">
          <span className="font-bold text-gray-900">נוצר:</span>{' '}
          <span className="text-gray-700">{formatCellValue(row['createdAt']) || '-'}</span>
        </div>
        <div className="rounded-md border bg-white p-2.5">
          <span className="font-bold text-gray-900">עודכן:</span>{' '}
          <span className="text-gray-700">{formatCellValue(row['syncedAt']) || '-'}</span>
        </div>
      </div>

      {row.statusHistory && row.statusHistory.length > 0 && (
        <div className="border-t pt-4">
          <h4 className="font-bold mb-2">היסטוריית סטטוס</h4>
          <div className="space-y-2">
            {row.statusHistory.map((change, index) => (
              <div key={index} className="text-sm bg-white p-2.5 rounded border">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{change.userAlias}</span>
                  <span className="text-gray-500">{formatCellValue(change.timestamp)}</span>
                </div>
                <div className="text-gray-700 mt-1">
                  <span className="font-bold">שינוי:</span> {change.from || 'ללא'} → {change.to || 'ללא'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {row.assignedTasks && row.assignedTasks.length > 0 && (
        <div className="border-t pt-4">
          <h4 className="font-bold mb-2">משימות מוקצות</h4>
          <div className="space-y-2">
            {row.assignedTasks.map((task, index) => (
              <div key={index} className="text-sm bg-white p-2.5 rounded border">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{task.title}</span>
                  <span className="text-gray-600">{task.category}</span>
                </div>
                <div className="text-gray-700 mt-1">
                  <span className="font-bold">הוקצה ע״י:</span> {task.assignedBy} - {formatCellValue(task.assignedAt)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="border-t pt-4">
        <div className="flex items-center justify-between mb-2">
          <h4 className="font-bold">הערות</h4>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCommentingResident(rowId)}
          >
            <MessageSquare className="h-3 w-3 mr-1" />
            הוסף הערה
          </Button>
        </div>

        {commentingResident === rowId && (
          <div className="mb-4 p-3 bg-white rounded border">
            <Textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder="הזן הערה..."
              className="mb-2"
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() => handleAddComment(row.id)}
                disabled={!newComment.trim()}
              >
                הוסף
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setCommentingResident(null);
                  setNewComment('');
                }}
              >
                ביטול
              </Button>
            </div>
          </div>
        )}

        {row.comments && row.comments.length > 0 ? (
          <div className="space-y-2">
            {row.comments.map((comment, index) => (
              <div key={index} className="text-sm bg-white p-2.5 rounded border">
                <div className="flex justify-between gap-2">
                  <span className="font-semibold">{comment.userAlias}</span>
                  <span className="text-gray-500">{formatCellValue(comment.timestamp)}</span>
                </div>
                <p className="mt-1 text-gray-700">{comment.text}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-gray-500 text-sm">אין הערות עדיין</p>
        )}
      </div>
    </div>
  );


  const mainFields = useMemo(() => {
    if (viewMode === 'compact') {
      return ['סטטוס', 'שם משפחה', 'שם פרטי', 'טלפון'];
    }
    return ['סטטוס', 'שם משפחה', 'שם פרטי', 'טלפון', 'שכונה'];
  }, [viewMode]);

  const extendedFields = useMemo(() => {
    const baseFields = [
      { field: 'מספר בית', priority: 1, column: 'B1' },
      { field: 'הורה/ילד', priority: 2, column: 'N1' },
      { field: 'מסגרת', priority: 3, column: 'H1' },
      { field: 'מקום מסגרת', priority: 4, column: 'I1' },
      { field: 'תאריך לידה', priority: 5, column: 'F1' },
      { field: 'סטטוס מגורים', priority: 6, column: 'M1' }
    ];
    if (viewMode === 'compact') {
      return [...baseFields, { field: 'שכונה', priority: 0 }].sort((a, b) => a.priority - b.priority);
    }
    return baseFields;
  }, [viewMode]);

  // Toggle row expansion
  const toggleRowExpansion = async (rowId) => {
    const isExpanding = !expandedRows[rowId];
    setExpandedRows(prev => ({
      ...prev,
      [rowId]: isExpanding
    }));

    // If expanding and resident has new comments, mark as read
    if (isExpanding) {
      const resident = residents.find(r => r.id === rowId);
      if (resident && (resident.hasNewComment || resident.hasNewReply)) {
        try {
          const residentRef = doc(db, 'residents', rowId);
          await updateDoc(residentRef, {
            hasNewComment: false,
            hasNewReply: false,
            updatedAt: serverTimestamp()
          });
        } catch (error) {
          console.error('Error marking resident comments as read:', error);
        }
      }
    }
  };

  // Handle status change
  const handleStatusChange = async (residentId, oldStatus, rawNewStatus) => {
    if (!currentUser || !residentId) return;

    const newStatus = rawNewStatus === 'NO_STATUS' ? '' : rawNewStatus;

    try {
      const residentRef = doc(db, 'residents', residentId);
      const now = new Date();
      
      // Update the resident status
      await updateDoc(residentRef, {
        [statusKey]: newStatus,
        updatedAt: now,
        lastStatusChange: {
          from: oldStatus,
          to: newStatus,
          timestamp: now,
          userId: currentUser.uid,
          userAlias: alias || currentUser.email
        },
        statusHistory: arrayUnion({
          from: oldStatus,
          to: newStatus,
          timestamp: now,
          userId: currentUser.uid,
          userAlias: alias || currentUser.email
        })
      });

      // Also update any tasks linked to this resident
      if (currentUser) {
        try {
          const tasksRef = collection(db, "tasks");
          const tasksQuery = query(tasksRef, where("residentId", "==", residentId));
          const tasksSnapshot = await getDocs(tasksQuery);
          
          // Update each task's residentStatus field to keep the display info updated,
          // but DO NOT change the main task status (as they are separate).
          const updatePromises = tasksSnapshot.docs.map(async (taskDoc) => {
            await updateDoc(doc(db, "tasks", taskDoc.id), {
              residentStatus: newStatus,
              updatedAt: now
            });
          });
          
          await Promise.all(updatePromises);
        } catch (error) {
          console.error('Error updating linked tasks:', error);
        }
      }

      // Send notification if status is critical
      if (newStatus === 'זקוקים לסיוע' || newStatus === 'לא בטוח') {
        const residentName = `${getFieldValue(residents.find(r => r.id === residentId), 'שם פרטי')} ${getFieldValue(residents.find(r => r.id === residentId), 'שם משפחה')}`;
        // This should ideally notify all relevant users, not just the current one.
        // For now, let's assume we notify the current user as an example.
        // A better implementation would be to get a list of subscribed users.
        const usersToNotifyQuery = query(collection(db, "users"));
        const usersToNotifySnapshot = await getDocs(usersToNotifyQuery);
        usersToNotifySnapshot.forEach(userDoc => {
          // Assuming createUserNotification is defined elsewhere or needs to be imported
          // For now, commenting out as it's not defined in the provided context
          // createUserNotification(userDoc.id, {
          //   message: `סטטוס תושב התעדכן: ${residentName} - ${newStatus}`,
          //   type: 'resident',
          //   subType: 'statusChange',
          //   link: `/` // Or a more specific link
          // });
        });
      }

      setEditingStatus(null);
      setNewStatus('');
    } catch (error) {
      console.error('Error updating status:', error);
      alert('שגיאה בעדכון הסטטוס. נסה שוב.');
    }
  };

  // Handle task assignment
  const handleAssignTask = async (residentId, residentData) => {
    if (!currentUser || !residentId) return;

    // Use helper to get clean values
    const firstName = getFieldValue(residentData, 'שם פרטי');
    const lastName = getFieldValue(residentData, 'שם משפחה');
    const neighborhood = getFieldValue(residentData, 'שכונה');
    const phone = getFieldValue(residentData, 'טלפון');
    const status = getFieldValue(residentData, 'סטטוס');

    try {
      // Use the standardized task creation function if available
      if (typeof window !== 'undefined' && window.createTaskFromExternal) {
        const taskData = {
          title: assignTaskData.title,
          subtitle: `תושב: ${firstName} ${lastName} - ${neighborhood}`,
          priority: assignTaskData.priority,
          category: assignTaskData.category,
          department: assignTaskData.category,
          creatorDepartment: currentUser.department || "",
          status: "מחכה",
          dueDate: new Date(),
          // Link to resident with proper field validation
          residentId: residentId,
          residentName: `${firstName} ${lastName}`,
          residentPhone: phone || "",
          residentNeighborhood: neighborhood || "",
          residentStatus: status || ""
        };

        const taskId = await window.createTaskFromExternal(taskData);
        
        if (taskId) {
          // Update resident with task assignment
          const residentRef = doc(db, 'residents', residentId);
          const now = new Date();
          await updateDoc(residentRef, {
            assignedTasks: arrayUnion({
              taskId: taskId,
              title: assignTaskData.title,
              category: assignTaskData.category,
              assignedAt: now,
              assignedBy: alias || currentUser.email || 'Unknown User'
            }),
            updatedAt: now
          });
        }
      } else {
        // Fallback to direct task creation with proper field validation
        const taskRef = doc(collection(db, "tasks"));
        const now = new Date();

        const taskData = {
          id: taskRef.id,
          userId: currentUser.uid,
          creatorId: currentUser.uid,
          creatorDepartment: currentUser.department || "",
          creatorAlias: alias || currentUser.email,
          assignTo: assignTaskData.category, // Use category as assignTo
          title: assignTaskData.title,
          subtitle: `תושב: ${firstName} ${lastName} - ${neighborhood}`,
          priority: assignTaskData.priority,
          category: assignTaskData.category,
          department: assignTaskData.category,
          status: "מחכה",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          dueDate: now,
          replies: [],
          isRead: false,
          isArchived: false,
          done: false,
          completedBy: null,
          completedAt: null,
          nudges: [],
          // Link to resident with proper field validation
          residentId: residentId,
          residentName: `${firstName} ${lastName}`,
          residentPhone: phone || "",
          residentNeighborhood: neighborhood || "",
          residentStatus: status || ""
        };

        await setDoc(taskRef, taskData);

        // Notify users in the assigned department if department is selected
        if (taskData.department && taskData.department.trim()) {
          await notifyUsersInDepartment(taskData.department, {
            message: `משימה חדשה מתושב: ${taskData.title}`,
            type: 'task',
            subType: 'created',
            link: `/`
          });
        }

        // Update resident with task assignment
        const residentRef = doc(db, 'residents', residentId);
        await updateDoc(residentRef, {
          assignedTasks: arrayUnion({
            taskId: taskRef.id,
            title: assignTaskData.title,
            category: assignTaskData.category,
            assignedAt: now,
            assignedBy: alias || currentUser.email || 'Unknown User'
          }),
          updatedAt: now
        });
      }

      // Reset form
      setAssignTaskData({
        title: '',
        category: RESIDENT_TASK_CATEGORIES[0],
        priority: 'רגיל'
      });
      setShowAssignDialog(null);
    } catch (error) {
      console.error("Error creating task:", error);
      alert("שגיאה ביצירת המשימה. נסה שוב.");
    }
  };

  // Handle adding comment
  const handleAddComment = async (residentId) => {
    if (!currentUser || !residentId || !newComment.trim()) return;

    try {
      const residentRef = doc(db, 'residents', residentId);
      const now = new Date();
      
      const commentText = newComment.trim();
      const comment = {
        text: commentText,
        timestamp: now,
        userId: currentUser.uid,
        userAlias: alias || currentUser.email
      };

      console.log(`Adding comment to resident ${residentId}: ${commentText}`);
      await updateDoc(residentRef, {
        comments: arrayUnion(comment),
        updatedAt: serverTimestamp()
      });

      // Also add this comment as a reply to all tasks linked to this resident
      try {
        console.log(`Searching for tasks linked to resident ${residentId}`);
        const tasksRef = collection(db, "tasks");
        const tasksQuery = query(tasksRef, where("residentId", "==", residentId));
        const tasksSnapshot = await getDocs(tasksQuery);
        
        console.log(`Found ${tasksSnapshot.docs.length} tasks for resident ${residentId}`);
        
        const replyPromises = tasksSnapshot.docs.map(async (taskDoc) => {
          const taskData = taskDoc.data();
          const taskRef = doc(db, "tasks", taskDoc.id);
          
          console.log(`Mirroring comment to task ${taskDoc.id}`);
          await updateDoc(taskRef, {
            replies: arrayUnion({
              text: `[הערה מתושב] ${commentText}`,
              timestamp: now,
              userId: currentUser.uid,
              userAlias: alias || currentUser.email,
              isRead: false
            }),
            hasNewReply: true,
            lastReplyAt: now,
            updatedAt: serverTimestamp()
          });

          // Notify task creator/assignee about the new comment
          if (taskData.creatorId && taskData.creatorId !== currentUser.uid) {
            // This is a placeholder for notification logic if available in this component
            // If notifyUsersInDepartment is available, we could use it
            console.log(`Notification would be sent to task creator ${taskData.creatorId}`);
          }
        });
        
        await Promise.all(replyPromises);
      } catch (taskError) {
        console.error('Error syncing resident comment to task replies:', taskError);
      }

      setNewComment('');
      setCommentingResident(null);
    } catch (error) {
      console.error('Error adding comment:', error);
      alert('שגיאה בהוספת הערה. נסה שוב.');
    }
  };
  
  if (residents.length === 0 && householdMembers.length === 0) {
    return (
      <div>
        {/* Render controls even when there are no residents, but disable some */}
        <div className="p-4 bg-gray-50 border-b flex items-center gap-2 text-sm">
          <div className="flex-grow grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2">
            <Input placeholder="חפש תושב..." disabled className="bg-gray-200 border-2" />
            <Select disabled dir="rtl">
              <SelectTrigger className="bg-gray-200 text-right">
                <SelectValue placeholder="כל הסטטוסים" />
              </SelectTrigger>
            </Select>
            <Button variant="outline" className="bg-gray-200 justify-end" disabled>
              <span>סנן לפי</span>
            </Button>
            <div className="flex items-center gap-2">
              <label className="text-sm font-medium text-gray-500">סדר לפי:</label>
              <Select disabled dir="rtl">
                <SelectTrigger className="bg-gray-200 w-auto text-right">
                  <SelectValue placeholder="זמן תגובה" />
                </SelectTrigger>
              </Select>
              <Button variant="outline" size="icon" className="bg-gray-200" disabled>
                <ArrowUpDown className="h-4 w-4" />
              </Button>
            </div>
          </div>
          {isAdmin && (
            <Button
              variant="outline"
              size="icon"
              className="shrink-0 bg-white text-blue-600 border-blue-300 hover:bg-blue-50"
              onClick={handleManualSync}
              disabled={isSyncing}
              title="סנכרן תושבים מהגיליון ללא הפעלת ירוק בעיניים"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
            </Button>
          )}
        </div>
        <div className="text-center text-gray-500 py-6">אין נתונים להצגה</div>
      </div>
    );
  }


  return (
    <div>
      {/* Filters and Sorting Controls */}
      <div className="p-4 bg-gray-50 border-b">
        {viewMode === 'full' ? (
          <div className={`grid max-w-full min-w-0 gap-2 text-sm ${isAdmin ? 'grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_auto_minmax(0,1fr)_auto]' : 'grid-cols-1 md:grid-cols-4'} sm:grid-cols-2`}>
              <Input
                placeholder="חפש תושב..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className={`bg-white min-w-0 border-2 ${isAdmin ? 'col-span-2 sm:col-span-1' : ''}`}
              />
              <div className="min-w-0">
                {renderStatusFilterControl("w-full")}
              </div>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="icon"
                  className="bg-white text-blue-600 border-blue-300 hover:bg-blue-50"
                  onClick={handleManualSync}
                  disabled={isSyncing}
                  title="סנכרן תושבים מהגיליון ללא הפעלת ירוק בעיניים"
                >
                  <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
                </Button>
              )}
              <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="bg-white justify-end">
                    <span>סנן לפי</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 max-w-[calc(100vw-24px)] overflow-visible bg-white p-3 shadow-lg" align="end" sideOffset={8} collisionPadding={16}>
                  <div className="grid gap-4">
                    <div className="space-y-2">
                      <h4 className="font-medium leading-none text-gray-900">הוסף פילטר</h4>
                      <p className="text-sm text-muted-foreground">
                        סנן תושבים לפי קטגוריות.
                      </p>
                    </div>
                    <div className="grid gap-2">
                      <Select
                        onValueChange={(field) => setCurrentAdvancedFilter({ field, value: '' })}
                        value={currentAdvancedFilter.field}
                        dir="rtl"
                      >
                        <SelectTrigger className="text-right bg-white">
                          <SelectValue placeholder="בחר שדה" />
                        </SelectTrigger>
                        <SelectContent className="text-right">
                          {ADVANCED_FILTER_FIELDS.map(field => (
                            <SelectItem key={field} value={field}>{field}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {currentAdvancedFilter.field && (
                        <Select
                          onValueChange={(value) => setCurrentAdvancedFilter(prev => ({ ...prev, value }))}
                          value={currentAdvancedFilter.value}
                          dir="rtl"
                        >
                          <SelectTrigger className="text-right bg-white">
                            <SelectValue placeholder="בחר ערך" />
                          </SelectTrigger>
                          <SelectContent className="text-right">
                            {advancedFilterOptions[currentAdvancedFilter.field]?.map(option => (
                              <SelectItem key={option} value={option}>{option}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Button
                        className="mt-1 min-h-10 w-full bg-[#3B82F6] font-bold text-white shadow-md hover:bg-[#2563EB] disabled:pointer-events-none disabled:opacity-100 disabled:bg-[#93C5FD] disabled:text-[#1E3A8A] disabled:shadow-none"
                        onClick={handleAddAdvancedFilter}
                        disabled={!currentAdvancedFilter.field || !currentAdvancedFilter.value}
                      >
                        הוסף
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <div className="flex min-w-0 items-center justify-end gap-2">
                <label className="text-sm font-medium">סדר לפי:</label>
                <Select value={sortBy} onValueChange={setSortBy} dir="rtl">
                  <SelectTrigger className="bg-white w-auto text-right">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="text-right">
                    <SelectItem value="syncedAt">זמן תגובה</SelectItem>
                    <SelectItem value="status">סטטוס</SelectItem>
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="icon"
                  className="bg-white"
                  onClick={() => setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'))}
                >
                  <ArrowUpDown className="h-4 w-4" />
                </Button>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={groupByFamily}
                  onChange={(event) => setGroupByFamily(event.target.checked)}
                />
                קיבוץ לפי משפחות
              </label>
              {groupByFamily && (
                <div className="text-xs text-gray-500">
                  {groupedCountLabel({
                    families: families.length,
                    people: familyPeopleCount(families),
                    totalFamilies: allFamilies.length,
                    totalPeople: familyPool.length,
                    filtered: filtersActive,
                  })}
                </div>
              )}
          </div>
        ) : (
          <div className="flex max-w-full min-w-0 flex-col gap-2 text-sm">
            <div className="grid max-w-full min-w-0 grid-cols-[minmax(0,1fr)_7rem] items-center gap-2 overflow-hidden">
              <Input
                placeholder="חפש תושב..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="min-w-0 bg-white border-2"
              />
              {renderStatusFilterControl("w-full")}
            </div>
            <div className="flex max-w-full min-w-0 items-center justify-between gap-2 overflow-hidden">
               <Popover open={popoverOpen} onOpenChange={setPopoverOpen}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="h-9 min-w-16 shrink-0 border-black bg-white px-4 text-sm text-black hover:bg-gray-50">
                    <span>סנן</span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 max-w-[calc(100vw-24px)] overflow-visible bg-white p-3 shadow-lg" align="end" sideOffset={8} collisionPadding={16}>
                  <div className="grid gap-4">
                    <div className="space-y-2">
                      <h4 className="font-medium leading-none text-gray-900">הוסף פילטר</h4>
                      <p className="text-sm text-muted-foreground">
                        סנן תושבים לפי קטגוריות.
                      </p>
                    </div>
                    <div className="grid gap-2">
                      <Select
                        onValueChange={(field) => setCurrentAdvancedFilter({ field, value: '' })}
                        value={currentAdvancedFilter.field}
                        dir="rtl"
                      >
                        <SelectTrigger className="text-right bg-white">
                          <SelectValue placeholder="בחר שדה" />
                        </SelectTrigger>
                        <SelectContent className="text-right">
                          {ADVANCED_FILTER_FIELDS.map(field => (
                            <SelectItem key={field} value={field}>{field}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      {currentAdvancedFilter.field && (
                        <Select
                          onValueChange={(value) => setCurrentAdvancedFilter(prev => ({ ...prev, value }))}
                          value={currentAdvancedFilter.value}
                          dir="rtl"
                        >
                          <SelectTrigger className="text-right bg-white">
                            <SelectValue placeholder="בחר ערך" />
                          </SelectTrigger>
                          <SelectContent className="text-right">
                            {advancedFilterOptions[currentAdvancedFilter.field]?.map(option => (
                              <SelectItem key={option} value={option}>{option}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}
                      <Button
                        className="mt-1 min-h-10 w-full bg-[#3B82F6] font-bold text-white shadow-md hover:bg-[#2563EB] disabled:pointer-events-none disabled:opacity-100 disabled:bg-[#93C5FD] disabled:text-[#1E3A8A] disabled:shadow-none"
                        onClick={handleAddAdvancedFilter}
                        disabled={!currentAdvancedFilter.field || !currentAdvancedFilter.value}
                      >
                        הוסף
                      </Button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
              <Select value={sortBy} onValueChange={setSortBy} dir="rtl">
                <SelectTrigger className="bg-white w-32 text-right shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="text-right">
                  <SelectItem value="syncedAt">זמן תגובה</SelectItem>
                  <SelectItem value="status">סטטוס</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="icon"
                className="bg-white shrink-0"
                onClick={() => setSortDirection(prev => (prev === 'asc' ? 'desc' : 'asc'))}
              >
                <ArrowUpDown className="h-4 w-4" />
              </Button>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="icon"
                  className="shrink-0 bg-white text-blue-600 border-blue-300 hover:bg-blue-50"
                  onClick={handleManualSync}
                  disabled={isSyncing}
                  title="סנכרן תושבים מהגיליון ללא הפעלת ירוק בעיניים"
                >
                  <RefreshCw className={`h-4 w-4 ${isSyncing ? 'animate-spin' : ''}`} />
                </Button>
              )}
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={groupByFamily}
                onChange={(event) => setGroupByFamily(event.target.checked)}
              />
              קיבוץ לפי משפחות
            </label>
            {groupByFamily && (
              <div className="text-xs text-gray-500">
                {groupedCountLabel({
                  families: families.length,
                  people: familyPeopleCount(families),
                  totalFamilies: allFamilies.length,
                  totalPeople: familyPool.length,
                  filtered: filtersActive,
                })}
              </div>
            )}
          </div>
        )}
      </div>
       {/* Active Advanced Filters */}
       {advancedFilters.length > 0 && (
        <div className="p-2 bg-gray-100 border-b flex flex-wrap gap-2 items-center justify-end">
          {advancedFilters.map((filter, index) => (
            <div key={index} className="flex items-center gap-1 bg-blue-100 text-blue-800 text-xs font-medium px-2.5 py-0.5 rounded-full">
              <span>{filter.field}: {filter.value}</span>
              <button onClick={() => handleRemoveAdvancedFilter(filter)} className="ml-1">
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      {viewMode === 'compact' ? (
        <div className="overflow-y-auto max-h-[70vh] max-w-full p-2 sm:p-3 bg-gray-50">
          <div className="space-y-3">
            {groupByFamily ? renderGroupedMobileCards() : filteredAndSortedResidents.map(renderMobileResidentCard)}
          </div>
        </div>
      ) : (
      <>
      <div className="sm:hidden overflow-y-auto max-h-[70vh] max-w-full p-2 sm:p-3 bg-gray-50">
        <div className="space-y-3">
          {groupByFamily ? renderGroupedMobileCards() : filteredAndSortedResidents.map(renderMobileResidentCard)}
        </div>
      </div>
      <div className="hidden sm:block overflow-x-auto overflow-y-auto max-h-[70vh] max-w-full">
      <table className="w-full table-fixed text-sm border-collapse min-w-[600px]">
        <thead className="sticky top-0 bg-gray-100 z-10">
          <tr>
            {/* Expand/collapse column */}
            <th className="w-10 flex-shrink-0"></th>
            {/* Consolidated status column */}
            <th className="w-6 flex-shrink-0 px-1"></th>
            {/* Main fields with explicit widths */}
            {mainFields.map((field) => {
              let width = 'w-auto';
              if (field === 'סטטוס') width = viewMode === 'compact' ? 'w-12' : 'w-28';
              else if (field === 'שם משפחה') width = 'w-32';
              else if (field === 'שם פרטי') width = 'w-32';
              else if (field === 'טלפון') width = viewMode === 'compact' ? 'w-12' : 'w-28';
              else if (field === 'שכונה') width = 'w-24';
              
              return (
                <th key={field} className={`${width} px-2 py-2 text-right font-semibold`}>
                  {field}
                </th>
              );
            })}
            {/* Actions column */}
            <th className="w-28 px-2 py-2 text-right font-semibold flex-shrink-0">פעולות</th>
          </tr>
        </thead>
        <tbody>
          {(groupByFamily ? families : [{ key: 'flat', singleton: true, members: filteredAndSortedResidents }]).map((family) => (
            <React.Fragment key={family.key}>
              {groupByFamily && !family.singleton && (
                <tr className="border-b bg-slate-100">
                  <td colSpan={mainFields.length + 3} className="px-3 py-2">
                    {renderFamilyHeader(family)}
                  </td>
                </tr>
              )}
              {family.members.map((row, idx) => {
            const status = getFieldValue(row, statusKey) || '';
            const colorClass = getStatusColor(status);
            const rowId = row.id || `row-${idx}`;
            const isExpanded = canResidentAct(row) && expandedRows[rowId];
            const isEditingStatus = editingStatus === rowId;
            const canAct = canResidentAct(row);

            return (
              <React.Fragment key={rowId}>
                {/* Main row */}
                <tr className={`border-b hover:bg-gray-50 ${memberMatched(row) ? 'bg-amber-50' : ''}`}>
                  {/* Expand/collapse button */}
                  <td className="px-2 py-2 text-center">
                    {canAct && (
                    <button 
                      onClick={() => toggleRowExpansion(rowId)}
                      className="hover:bg-gray-200 rounded p-1"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 text-gray-500" />
                      ) : (
                        <ChevronRight className="h-4 w-4 text-gray-500" />
                      )}
                    </button>
                    )}
                  </td>
                  {/* Consolidated status and notification column */}
                  <td className="align-top px-1 py-2 w-4">
                    <div className="flex flex-col items-center gap-1.5 relative">
                      {/* Main resident status color bar */}
                      <span className={`inline-block w-2.5 h-8 rounded-full shadow-sm ${colorClass}`} title={`סטטוס: ${status || 'ללא'}`}></span>
                      
                      {/* Pulsating notification dot - placed on top of or near the status bar */}
                      {(getResidentTaskSummary(row.id)?.hasUnreadReplies || row.hasNewComment || row.hasNewReply) && (
                        <div className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-600 border-2 border-white animate-pulse z-10" title="יש תגובה או הערה חדשה!" />
                      )}

                      {/* Task status summary dots */}
                      {getResidentTaskSummary(row.id) && (
                        <div className="flex flex-col gap-1">
                          {getResidentTaskSummary(row.id).pending > 0 && <div className="w-2 h-2 rounded-full bg-red-500 shadow-sm" title={`${getResidentTaskSummary(row.id).pending} משימות מחכות`} />}
                          {getResidentTaskSummary(row.id).inProgress > 0 && <div className="w-2 h-2 rounded-full bg-orange-500 shadow-sm" title={`${getResidentTaskSummary(row.id).inProgress} משימות בטיפול`} />}
                          {getResidentTaskSummary(row.id).completed > 0 && <div className="w-2 h-2 rounded-full bg-green-500 shadow-sm" title={`${getResidentTaskSummary(row.id).completed} משימות טופלו`} />}
                        </div>
                      )}
                    </div>
                  </td>
                  {/* Main fields */}
                  {mainFields.map((field) => (
                    <td key={field} className="px-2 py-2 align-top max-w-0">
                      {field === 'סטטוס' && isEditingStatus ? (
                        <div className="flex items-center gap-2 flex-wrap">
                          <Select value={newStatus} onValueChange={setNewStatus} dir="rtl">
                            <SelectTrigger className="w-32 bg-white border-gray-300 focus:border-blue-500 focus:ring-blue-500 text-right">
                              <SelectValue placeholder="בחר סטטוס" />
                            </SelectTrigger>
                            <SelectContent className="bg-white border border-gray-200 shadow-lg text-right">
                              <SelectItem value="NO_STATUS">ללא סטטוס</SelectItem>
                              <SelectItem value="כולם בסדר">כולם בסדר</SelectItem>
                              <SelectItem value="זקוקים לסיוע">זקוקים לסיוע</SelectItem>
                              <SelectItem value="לא בטוח">לא בטוח</SelectItem>
                              <SelectItem value="פצוע">פצוע</SelectItem>
                            </SelectContent>
                          </Select>
                          <Button 
                            size="sm" 
                            onClick={() => handleStatusChange(row.id, status, newStatus)}
                            disabled={newStatus === undefined}
                          >
                            שמור
                          </Button>
                          <Button 
                            size="sm" 
                            variant="outline"
                            onClick={() => {
                              setEditingStatus(null);
                              setNewStatus('');
                            }}
                          >
                            ביטול
                          </Button>
                        </div>
                      ) : field === 'טלפון' && viewMode === 'compact' ? (
                        <a href={getPhoneHref(getFieldValue(row, 'טלפון')) || undefined} className="flex justify-center items-center h-full">
                          <Phone className="h-4 w-4 text-gray-600" />
                        </a>
                      ) : (
                        <div className="flex items-center justify-between min-w-0 gap-1">
                          <div className="flex flex-col min-w-0">
                            <span className={`truncate ${row.assignedTasks && row.assignedTasks.length > 0 ? 'font-semibold text-blue-600' : ''}`}>
                              {field === 'סטטוס' && (!getFieldValue(row, field) || getFieldValue(row, field).trim() === '') 
                                ? 'ללא סטטוס' 
                                : formatCellValue(getFieldValue(row, field))}
                            </span>
                            {field === 'שם פרטי' && getResidentTaskSummary(row.id) && (
                              <div className="flex gap-1 mt-0.5">
                                {getResidentTaskSummary(row.id).pending > 0 && (
                                  <span className="text-[10px] bg-red-100 text-red-700 px-1 rounded border border-red-200">
                                    {getResidentTaskSummary(row.id).pending} מחכות
                                  </span>
                                )}
                                {getResidentTaskSummary(row.id).inProgress > 0 && (
                                  <span className="text-[10px] bg-orange-100 text-orange-700 px-1 rounded border border-orange-200">
                                    {getResidentTaskSummary(row.id).inProgress} בטיפול
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                          {field === 'סטטוס' && currentUser && canAct && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingStatus(rowId);
                                setNewStatus(status || 'NO_STATUS');
                              }}
                              className="ml-2 hover:bg-gray-200 rounded p-1 flex-shrink-0"
                            >
                              <Edit2 className="h-3 w-3 text-gray-500" />
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  ))}
                  {/* Actions column */}
                  <td className="px-2 py-2 text-center">
                    {canAct && (
                    <div className="flex gap-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowAssignDialog(row);
                        }}
                        className={`text-xs ${row.assignedTasks && row.assignedTasks.length > 0 ? 'bg-blue-100 border-blue-300 text-blue-700' : ''}`}
                      >
                        <UserPlus className="h-3 w-3 sm:mr-1" />
                        <span className="hidden sm:inline">
                          {row.assignedTasks && row.assignedTasks.length > 0 ? `${row.assignedTasks.length} משימות` : 'הקצה'}
                        </span>
                      </Button>
                    </div>
                    )}
                  </td>
                </tr>
                
                {/* Expanded details row */}
                {isExpanded && (
                  <tr className="bg-gray-50 border-b">
                    <td colSpan={mainFields.length + 3} className="px-4 py-3">
                      {renderExpandedResidentContent(row, rowId)}
                    </td>
                  </tr>
                )}
              </React.Fragment>
            );
              })}
            </React.Fragment>
          ))}
        </tbody>
      </table>
      </div>
      </>
      )}

      {/* Task Assignment Dialog */}
      <Dialog open={!!showAssignDialog} onOpenChange={() => setShowAssignDialog(null)}>
        <DialogContent className="bg-white border border-gray-200 shadow-lg">
          <DialogHeader className="bg-gray-50 border-b border-gray-200 p-4 -mx-6 -mt-6 mb-4">
            <DialogTitle className="text-lg font-semibold text-gray-900">
              הקצאת משימה לתושב: {showAssignDialog ? `${showAssignDialog['שם פרטי']} ${showAssignDialog['שם משפחה']}` : ''}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 px-2">
            <div>
              <label className="block text-sm font-medium mb-2 text-gray-700">כותרת המשימה</label>
              <Input
                value={assignTaskData.title}
                onChange={(e) => setAssignTaskData(prev => ({ ...prev, title: e.target.value }))}
                placeholder="הזן כותרת משימה..."
                className="bg-white border-gray-300 focus:border-blue-500 focus:ring-blue-500"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium mb-2 text-gray-700">קטגוריה</label>
                <Select
                  value={assignTaskData.category}
                  onValueChange={(value) => setAssignTaskData(prev => ({ ...prev, category: value }))}
                  dir="rtl"
                >
                  <SelectTrigger className="bg-white border-gray-300 focus:border-blue-500 focus:ring-blue-500 text-right">
                    <SelectValue placeholder="בחר קטגוריה" />
                  </SelectTrigger>
                  <SelectContent className="bg-white border border-gray-200 shadow-lg text-right">
                    {RESIDENT_TASK_CATEGORIES.map(category => (
                      <SelectItem key={category} value={category} className="hover:bg-gray-50">
                        {category}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="block text-sm font-medium mb-2 text-gray-700">עדיפות</label>
                <Select
                  value={assignTaskData.priority}
                  onValueChange={(value) => setAssignTaskData(prev => ({ ...prev, priority: value }))}
                  dir="rtl"
                >
                  <SelectTrigger className="bg-white border-gray-300 focus:border-blue-500 focus:ring-blue-500 text-right">
                    <SelectValue placeholder="בחר עדיפות" />
                  </SelectTrigger>
                  <SelectContent className="bg-white border border-gray-200 shadow-lg text-right">
                    <SelectItem value="דחוף" className="hover:bg-gray-50">דחוף</SelectItem>
                    <SelectItem value="רגיל" className="hover:bg-gray-50">רגיל</SelectItem>
                    <SelectItem value="נמוך" className="hover:bg-gray-50">נמוך</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter className="bg-gray-50 border-t border-gray-200 p-4 -mx-6 -mb-6 mt-6 flex justify-center">
              <Button 
                onClick={() => handleAssignTask(showAssignDialog.id, showAssignDialog)}
                disabled={!assignTaskData.title}
              >
                צור משימה
              </Button>
            </DialogFooter>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ResidentsManagement;