import React, { useState, useEffect, useRef, useMemo, useCallback, useId } from "react";
import { createPortal } from "react-dom";
import {
  ThumbsDown,
  Users, Sparkles, ClipboardList, FolderPlus, Folder, Calendar, Star,
  Presentation, Lightbulb, ShieldCheck, LayoutGrid, PlusCircle, Link2, Globe,
  Search, ChevronDown, RefreshCw, Upload, Lock, MoreHorizontal, ArrowDown,
  ArrowLeft, Send, Loader2, CheckCircle2, Circle, Clock, Video, Hash, Target,
  ListChecks, BarChart3, MessageSquareText, FileText, Quote, AlertTriangle,
  Zap, Activity, Rocket, ChevronLeft, Download, Share2, Play, Pause, Maximize2, Volume2, VolumeX, PictureInPicture2,
  Check, Mail, Plus, Trash2, CalendarCheck, PanelRightClose, Bell, Settings, Type, Copy, Pencil,
  HelpCircle, LogOut, ChevronRight, X, ThumbsUp, SlidersHorizontal, Filter, KeyRound,
  ChevronsDownUp, ChevronsUpDown, Eye, ChevronUp, MinusCircle, MoreVertical,
  Captions, AudioLines, ImagePlus, Paperclip, Languages,
  Building2, UserPlus, UsersRound, FolderLock, Info,
} from "lucide-react";
import { THEME_LIST, getTheme, customTheme, coerceDeck, deckHTML } from "./slides/deck.js";
import { exportPptx } from "./slides/pptx.js";
import { EXTRA_LANGS } from "./i18n-extra.js";
import { translatedMeeting, requestReportTranslation } from "./report-translation.js";
import { parseMeetingUrl, platformLabel } from "../shared/meeting-platform.js";
import { captureFailureMessage, delayedProcessingCount, failedCaptures, savedRecordingUrl } from "./media/meeting-activity.js";
import { captureDisplayStatus, captureDispatchMessage, dispatchAccepted, meetingCaptureMode, recordingPlaybackUrl, zoomAuthorizationLabel, zoomAuthorizationSummary, zoomCaptureErrorMessage } from "./media/meeting-capture.js";
import ZoomConnection from "./integrations/ZoomConnection.jsx";
import { zoomReturn, ZOOM_CONNECT_URL } from "./integrations/zoom-connection.js";
import { deletionMessage, pendingDeletionItems, requestDeletion } from "./media/deletion.js";
import PendingDeletions from "./media/PendingDeletions.jsx";
import {
  Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, AreaChart, Area,
} from "recharts";

/* ------------------------------------------------------------------ */
/*  Octomeet.ai - Meeting Intelligence (Read.ai-style clone - Phase 0) */
/* ------------------------------------------------------------------ */

const SPEAKER_COLORS = ["#7C3AED", "#0EA5E9", "#10B981", "#F59E0B", "#F43F5E", "#14B8A6", "#8B5CF6", "#EC4899"];
// LOCAL "today" (computed at load) - this was a hardcoded demo date, which broke the
// TODAY/THIS WEEK buckets and the "Today" filter for every real meeting.
const REF_TODAY = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();

const VIDEOS = [
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/SubaruOutbackOnStreetAndDirt.mp4",
  "https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/TearsOfSteel.mp4",
];

const SEED_RECENT = [
  { bucket: "LAST WEEK", items: ["Which brands do they currently use?", "How is the sales vertical structured?", "Feedback recap - Acme & Vertex"] },
  { bucket: "LAST 30 DAYS", items: ["Which AI tools does he use?", "What are the two brands mentioned?", "What is the status of this deal?", "Maria Lopez"] },
  { bucket: "OLDER", items: ["Who participated? List names", "Northwind intro and next steps", "Pricing tiers discussed", "Pilot timeline"] },
];

/* ------------------------------ i18n ------------------------------- */
const LANGS = [
  { code: "en", label: "English" }, { code: "es", label: "Español" }, { code: "pt", label: "Português" },
  { code: "fr", label: "Français" }, { code: "hi", label: "हिन्दी" }, { code: "it", label: "Italiano" },
  { code: "ru", label: "Русский" }, { code: "de", label: "Deutsch" }, { code: "zh", label: "中文" },
  { code: "ja", label: "日本語" }, { code: "nl", label: "Nederlands" }, { code: "da", label: "Dansk" },
  { code: "fi", label: "Suomi" }, { code: "sv", label: "Svenska" }, { code: "no", label: "Norsk" },
  { code: "ca", label: "Català" }, { code: "ko", label: "한국어" }, { code: "pl", label: "Polski" },
  { code: "uk", label: "Українська" }, { code: "he", label: "עברית", rtl: true },
];
const LCODE = { en: "EN", es: "ES", pt: "PT", fr: "FR", hi: "HI", it: "IT", ru: "RU", de: "DE", zh: "中", ja: "あ", nl: "NL", da: "DA", fi: "FI", sv: "SV", no: "NO", ca: "CA", ko: "한", pl: "PL", uk: "UK", he: "ע" };
const KEYS = ["addPeople","ask","reports","folders","calendar","forYou","coaching","recommendations","meetingPolicy","integrations","enterprise","manage","addToLive","smartScheduler","copyLink","copied","askAnything","reportsTab","incompleteTab","lastRefreshed","upload","filterByTitle","allReports","anytime","type","source","folder","owner","report","dateTime","today","thisWeek","thisMonth","earlier","plansPricing"];
const _t = {
  en: ["Add People","Ask Octo","Reports","Folders","Calendar","For You","Coaching","Recommendations","Meeting Policy","Integrations","Enterprise","Manage","Add to live meeting","Smart Scheduler Link","Copy link","Copied!","Ask Octo anything...","Reports","Incomplete","Last refreshed at 3:00 PM","Upload","Filter by report title...","All Reports","Anytime","Type","Source","Folder","Owner","Report","Date & Time","TODAY","THIS WEEK","THIS MONTH","EARLIER","Plans & Pricing"],
  es: ["Agregar personas","Preguntar a Octo","Reportes","Carpetas","Calendario","Para ti","Coaching","Recomendaciones","Política de reuniones","Integraciones","Enterprise","Gestionar","Agregar a reunión en vivo","Enlace Smart Scheduler","Copiar enlace","¡Copiado!","Pregúntale lo que sea a Octo...","Reportes","Incompletos","Actualizado a las 3:00 PM","Subir","Filtrar por título...","Todos los reportes","Cualquier fecha","Tipo","Origen","Carpeta","Dueño","Reporte","Fecha y hora","HOY","ESTA SEMANA","ESTE MES","ANTERIORES","Planes y precios"],
  pt: ["Adicionar pessoas","Perguntar ao Octo","Relatórios","Pastas","Calendário","Para você","Coaching","Recomendações","Política de reuniões","Integrações","Enterprise","Gerenciar","Adicionar à reunião ao vivo","Link do Smart Scheduler","Copiar link","Copiado!","Pergunte qualquer coisa ao Octo...","Relatórios","Incompletos","Atualizado às 15:00","Enviar","Filtrar por título...","Todos os relatórios","Qualquer data","Tipo","Origem","Pasta","Dono","Relatório","Data e hora","HOJE","ESTA SEMANA","ESTE MÊS","ANTERIORES","Planos e preços"],
  fr: ["Ajouter des personnes","Demander à Octo","Rapports","Dossiers","Calendrier","Pour vous","Coaching","Recommandations","Politique de réunion","Intégrations","Enterprise","Gérer","Ajouter à une réunion en direct","Lien Smart Scheduler","Copier le lien","Copié !","Demandez ce que vous voulez à Octo...","Rapports","Incomplets","Actualisé à 15:00","Importer","Filtrer par titre...","Tous les rapports","À tout moment","Type","Source","Dossier","Propriétaire","Rapport","Date et heure","AUJOURD'HUI","CETTE SEMAINE","CE MOIS-CI","PLUS ANCIENS","Forfaits et tarifs"],
  hi: ["लोग जोड़ें","Octo से पूछें","रिपोर्ट्स","फ़ोल्डर","कैलेंडर","आपके लिए","कोचिंग","सुझाव","मीटिंग नीति","इंटीग्रेशन","Enterprise","प्रबंधित करें","लाइव मीटिंग में जोड़ें","Smart Scheduler लिंक","लिंक कॉपी करें","कॉपी हो गया!","Octo से कुछ भी पूछें...","रिपोर्ट्स","अधूरी","3:00 PM पर अपडेट किया","अपलोड","शीर्षक से फ़िल्टर करें...","सभी रिपोर्ट्स","कभी भी","प्रकार","स्रोत","फ़ोल्डर","मालिक","रिपोर्ट","दिनांक और समय","आज","इस सप्ताह","इस महीने","पुराने","प्लान और कीमतें"],
  it: ["Aggiungi persone","Chiedi a Octo","Report","Cartelle","Calendario","Per te","Coaching","Raccomandazioni","Politica riunioni","Integrazioni","Enterprise","Gestisci","Aggiungi a riunione dal vivo","Link Smart Scheduler","Copia link","Copiato!","Chiedi qualsiasi cosa a Octo...","Report","Incompleti","Aggiornato alle 15:00","Carica","Filtra per titolo...","Tutti i report","Sempre","Tipo","Origine","Cartella","Proprietario","Report","Data e ora","OGGI","QUESTA SETTIMANA","QUESTO MESE","PRECEDENTI","Piani e prezzi"],
  ru: ["Добавить людей","Спросить Octo","Отчёты","Папки","Календарь","Для вас","Коучинг","Рекомендации","Политика встреч","Интеграции","Enterprise","Управление","Добавить к встрече","Ссылка Smart Scheduler","Копировать ссылку","Скопировано!","Спросите Octo о чём угодно...","Отчёты","Незавершённые","Обновлено в 15:00","Загрузить","Фильтр по названию...","Все отчёты","Любое время","Тип","Источник","Папка","Владелец","Отчёт","Дата и время","СЕГОДНЯ","НА ЭТОЙ НЕДЕЛЕ","В ЭТОМ МЕСЯЦЕ","РАНЕЕ","Тарифы и цены"],
  de: ["Personen hinzufügen","Octo fragen","Berichte","Ordner","Kalender","Für dich","Coaching","Empfehlungen","Meeting-Richtlinie","Integrationen","Enterprise","Verwalten","Zu Live-Meeting hinzufügen","Smart-Scheduler-Link","Link kopieren","Kopiert!","Frag Octo alles...","Berichte","Unvollständig","Aktualisiert um 15:00","Hochladen","Nach Titel filtern...","Alle Berichte","Jederzeit","Typ","Quelle","Ordner","Besitzer","Bericht","Datum & Uhrzeit","HEUTE","DIESE WOCHE","DIESEN MONAT","FRÜHER","Pläne & Preise"],
  zh: ["添加成员","问 Octo","报告","文件夹","日历","为你推荐","辅导","建议","会议政策","集成","Enterprise","管理","添加到实时会议","Smart Scheduler 链接","复制链接","已复制！","向 Octo 提任何问题...","报告","未完成","更新于 15:00","上传","按标题筛选...","所有报告","任何时间","类型","来源","文件夹","所有者","报告","日期和时间","今天","本周","本月","更早","套餐与价格"],
  ja: ["メンバーを追加","Octoに聞く","レポート","フォルダ","カレンダー","あなたへ","コーチング","おすすめ","会議ポリシー","連携","Enterprise","管理","ライブ会議に追加","Smart Schedulerリンク","リンクをコピー","コピーしました！","Octoに何でも聞いてください...","レポート","未完了","15:00 に更新","アップロード","タイトルで絞り込み...","すべてのレポート","いつでも","種類","ソース","フォルダ","オーナー","レポート","日時","今日","今週","今月","以前","プランと料金"],
  nl: ["Mensen toevoegen","Vraag Octo","Rapporten","Mappen","Agenda","Voor jou","Coaching","Aanbevelingen","Vergaderbeleid","Integraties","Enterprise","Beheren","Aan live-meeting toevoegen","Smart Scheduler-link","Link kopiëren","Gekopieerd!","Vraag Octo alles...","Rapporten","Onvolledig","Bijgewerkt om 15:00","Uploaden","Filter op titel...","Alle rapporten","Altijd","Type","Bron","Map","Eigenaar","Rapport","Datum en tijd","VANDAAG","DEZE WEEK","DEZE MAAND","EERDER","Abonnementen en prijzen"],
  da: ["Tilføj personer","Spørg Octo","Rapporter","Mapper","Kalender","Til dig","Coaching","Anbefalinger","Mødepolitik","Integrationer","Enterprise","Administrer","Føj til live-møde","Smart Scheduler-link","Kopiér link","Kopieret!","Spørg Octo om alt...","Rapporter","Ufuldstændige","Opdateret kl. 15:00","Upload","Filtrér efter titel...","Alle rapporter","Når som helst","Type","Kilde","Mappe","Ejer","Rapport","Dato og tid","I DAG","DENNE UGE","DENNE MÅNED","TIDLIGERE","Abonnementer og priser"],
  fi: ["Lisää henkilöitä","Kysy Octolta","Raportit","Kansiot","Kalenteri","Sinulle","Valmennus","Suositukset","Kokouskäytäntö","Integraatiot","Enterprise","Hallitse","Lisää live-kokoukseen","Smart Scheduler -linkki","Kopioi linkki","Kopioitu!","Kysy Octolta mitä vain...","Raportit","Keskeneräiset","Päivitetty klo 15:00","Lataa","Suodata otsikolla...","Kaikki raportit","Milloin tahansa","Tyyppi","Lähde","Kansio","Omistaja","Raportti","Päivä ja aika","TÄNÄÄN","TÄLLÄ VIIKOLLA","TÄSSÄ KUUSSA","AIEMMIN","Paketit ja hinnat"],
  sv: ["Lägg till personer","Fråga Octo","Rapporter","Mappar","Kalender","För dig","Coachning","Rekommendationer","Mötespolicy","Integrationer","Enterprise","Hantera","Lägg till i livemöte","Smart Scheduler-länk","Kopiera länk","Kopierad!","Fråga Octo vad som helst...","Rapporter","Ofullständiga","Uppdaterad 15:00","Ladda upp","Filtrera efter titel...","Alla rapporter","När som helst","Typ","Källa","Mapp","Ägare","Rapport","Datum och tid","IDAG","DENNA VECKA","DENNA MÅNAD","TIDIGARE","Planer och priser"],
  no: ["Legg til personer","Spør Octo","Rapporter","Mapper","Kalender","For deg","Coaching","Anbefalinger","Møtepolicy","Integrasjoner","Enterprise","Administrer","Legg til i direktemøte","Smart Scheduler-lenke","Kopier lenke","Kopiert!","Spør Octo om hva som helst...","Rapporter","Ufullstendige","Oppdatert 15:00","Last opp","Filtrer etter tittel...","Alle rapporter","Når som helst","Type","Kilde","Mappe","Eier","Rapport","Dato og tid","I DAG","DENNE UKEN","DENNE MÅNEDEN","TIDLIGERE","Planer og priser"],
  ca: ["Afegeix persones","Pregunta a Octo","Informes","Carpetes","Calendari","Per a tu","Coaching","Recomanacions","Política de reunions","Integracions","Enterprise","Gestiona","Afegeix a reunió en directe","Enllaç Smart Scheduler","Copia l'enllaç","Copiat!","Pregunta qualsevol cosa a Octo...","Informes","Incomplets","Actualitzat a les 15:00","Puja","Filtra per títol...","Tots els informes","Sempre","Tipus","Font","Carpeta","Propietari","Informe","Data i hora","AVUI","AQUESTA SETMANA","AQUEST MES","ANTERIORS","Plans i preus"],
  ko: ["사람 추가","Octo에게 질문","리포트","폴더","캘린더","회원님을 위한","코칭","추천","회의 정책","연동","Enterprise","관리","실시간 회의에 추가","Smart Scheduler 링크","링크 복사","복사됨!","Octo에게 무엇이든 물어보세요...","리포트","미완료","오후 3:00에 업데이트됨","업로드","제목으로 필터...","모든 리포트","언제든지","유형","소스","폴더","소유자","리포트","날짜 및 시간","오늘","이번 주","이번 달","이전","요금제 및 가격"],
  pl: ["Dodaj osoby","Zapytaj Octo","Raporty","Foldery","Kalendarz","Dla Ciebie","Coaching","Rekomendacje","Zasady spotkań","Integracje","Enterprise","Zarządzaj","Dodaj do spotkania na żywo","Link Smart Scheduler","Kopiuj link","Skopiowano!","Zapytaj Octo o cokolwiek...","Raporty","Niekompletne","Zaktualizowano o 15:00","Prześlij","Filtruj po tytule...","Wszystkie raporty","Kiedykolwiek","Typ","Źródło","Folder","Właściciel","Raport","Data i godzina","DZIŚ","W TYM TYGODNIU","W TYM MIESIĄCU","WCZEŚNIEJ","Plany i ceny"],
  uk: ["Додати людей","Запитати Octo","Звіти","Папки","Календар","Для вас","Коучинг","Рекомендації","Політика зустрічей","Інтеграції","Enterprise","Керувати","Додати до онлайн-зустрічі","Посилання Smart Scheduler","Копіювати посилання","Скопійовано!","Запитайте Octo про що завгодно...","Звіти","Незавершені","Оновлено о 15:00","Завантажити","Фільтр за назвою...","Усі звіти","Будь-коли","Тип","Джерело","Папка","Власник","Звіт","Дата й час","СЬОГОДНІ","ЦЬОГО ТИЖНЯ","ЦЬОГО МІСЯЦЯ","РАНІШЕ","Плани та ціни"],
  he: ["הוסף אנשים","שאל את Octo","דוחות","תיקיות","יומן","בשבילך","אימון","המלצות","מדיניות פגישות","אינטגרציות","Enterprise","ניהול","הוסף לפגישה חיה","קישור Smart Scheduler","העתק קישור","הועתק!","שאל את Octo כל דבר...","דוחות","לא הושלמו","עודכן ב-15:00","העלה","סנן לפי כותרת...","כל הדוחות","בכל זמן","סוג","מקור","תיקייה","בעלים","דוח","תאריך ושעה","היום","השבוע","החודש","קודם","תוכניות ומחירים"],
};
const TR = Object.fromEntries(Object.entries(_t).map(([lng, arr]) => [lng, Object.fromEntries(KEYS.map((k, i) => [k, arr[i]]))]));

// Extensible supplementary dictionary (object-per-language; easy to add keys). Merged into TR.
// EN + ES are complete; other languages fall back to EN via t()/tr() automatically.
const EXTRA = {
  en: {
    // video player
    audioTranslation: "Audio translation", translatingAudio: "Translating audio to", dubKeepsVoices: "AI voices, keeps each speaker", original: "Original",
    subtitles: "Subtitles", off: "Off", translatingSubs: "Translating subtitles…", play: "Play", trailer: "Trailer", highlights: "Highlights", recording: "Recording",
    settings: "Settings", playbackSpeed: "Playback speed", showSpeakerNames: "Show speaker name on screen", showMetricsOverlay: "Show metrics on screen", showHighlightsOverlay: "Show highlights on screen", autoplayClick: "Auto-play video on click",
    recordingWillAppear: "Recording will appear here once processed.",
    videoExpired: "This video was kept for the period set by your plan and is no longer stored. The transcript and the full report are still here.",
    audioOnly: "The full video was kept for the period set by your plan. The audio, the transcript and the full report are still here.",
    videoExpires: "The full video stays here until {when}. Download it to keep it; the audio, transcript and report stay.", downloadVideo: "Download video (MP4)",
    videoInDrive: "A copy of the full video is in your company's Google Drive.", openInDrive: "Open in Drive",
    // report tabs
    notes: "Notes", transcript: "Transcript", deepDive: "Deep Dive", coachingTab: "Coaching", highlightsTab: "Highlights", chaptersTopics: "Chapters & Topics", pitchAnalysis: "Pitch Analysis",
    // notes
    summary: "Summary", keyTakeaways: "Key takeaways", actionItems: "Action Items", nextSteps: "Next Steps", keyQuestions: "Key Questions", standard: "standard", short: "short",
    noSummary: "No summary available for this meeting.", noActionItems: "No action items detected.", noNextSteps: "No next steps detected.", noKeyQuestions: "No key questions detected.",
    markComplete: "Mark as done", markIncomplete: "Mark as not done",
    // deep dive / scores
    participationTalk: "Participation (talk time)", scores: "Scores", sentimentOverTime: "Sentiment over time", notEnoughSentiment: "Not enough data for a sentiment timeline.",
    readScore: "Octo Score", engagement: "Engagement", sentiment: "Sentiment", balance: "Balance", clarity: "Clarity", charisma: "Charisma",
    // coaching
    strengths: "Strengths", areasToImprove: "Areas to improve", tips: "Tips", talkingPace: "Talking Pace", impact: "Impact", perSpeaker: "Per-speaker breakdown",
    // pitch analysis
    pitchOverall: "Overall pitch", pitchWhatWorked: "What worked", pitchImprove: "How to improve", pitchNextTime: "Say this next time", pitchNoData: "Not enough spoken content to analyze the pitch.", pitchIntro: "AI pitch coaching per speaker, based on proven presentation & persuasion best practices.",
    // reports list
    searchMCP: "Search meeting, company or person…", analytics: "Analytics", aiDoc: "AI Doc", presentation: "Presentation", refresh: "Refresh",
    autoShareParticipants: "Auto-share with participants from my organization", autoShareOnMsg: "Reports will now go to participants from your organization automatically", autoShareOffMsg: "Auto-share with participants turned off",
    selMeetingsAnalytics: "Select one or more meetings to see analytics.", selMeetingsDoc: "Select one or more meetings to generate a document.", selMeetingsPres: "Select one or more meetings to generate a presentation.",
    participants: "Participants", copyEmails: "Copy emails", copyGuestEmails: "Copy guest emails", emailGuests: "Email guests", noParticipantData: "No participant data.", noEmailOnFile: "no email on file", invitedDidntJoin: "Invited - didn't join",
    dateCustom: "Custom", dateApply: "Apply", dateClear: "Clear", dateStart: "Start date", dateEnd: "End date",
    openDoc: "Open doc", openSlides: "Open slides", newSlides: "New", docTipShort: "Polished PDF / Word doc of this meeting.",
    allTypes: "All types", completed: "Completed", inProgressF: "In progress", noReportsYet: "No reports yet.", renameReport: "Rename Report", deleteReport: "Delete Report", selectAll: "Select all",
    // presentation composer
    slides: "Slides", theme: "Theme", images: "Images", noImages: "No images", aiImages: "✨ AI images", customColor: "Custom color", pickColor: "Pick your accent color", lightBg: "Light", darkBg: "Dark",
    pickColors: "Custom palette", bgColor: "Background color", accentColor: "Accent color",
    // hardcoded-string sweep
    statusScheduled: "🗓️ OctoMeet is scheduled to join this meeting and will start recording automatically at the start time.", statusJoining: "🔄 OctoMeet is joining the meeting now. Admit it from the waiting room to start recording.", statusInCall: "🟡 OctoMeet is in the meeting. Recording will begin once allowed.",
    statusRecording: "🔴 OctoMeet is recording live. Your AI report will appear here automatically when the meeting ends.", statusProcessing: "⏳ Processing this meeting. The recording and report will appear as they become available.", octoMeetScore: "Octo Score",
    octoMeetScoreTip: "how effective the meeting was, combining real-time sentiment and engagement.", badgeScheduled: "Scheduled", badgeJoining: "Joining…",
    badgeInCall: "In call", badgeRecording: "Recording", badgeProcessing: "Processing report…",
    badgeFailed: "Failed", signInToViewReport: "Sign in to view this report", reportRestrictedContinue: "This report is restricted. Continue with the account it was shared with",
    redirecting: "Redirecting…", emailMeCodeInstead: "Email me a code instead", enter6DigitCode: "Enter the 6-digit code we emailed to",
    shareInvitedEmail: "the invited email", shareYourEmail: "your email", shareCodeSent: "We sent a 6-digit code to {email}", shareCodeSendFailed: "Could not send the code. Try again.",
    shareCodeRequired: "Enter the 6-digit code", shareCodeExpired: "Code expired. Tap Resend code.", shareCodeIncorrect: "Incorrect code", shareVerificationFailed: "Could not verify the code. Try again.",
    shareWrongAccount: "{account} does not have access. This report was shared with {invited}. Switch accounts or use the email code below.", or: "or",
    reportSuggestedAnswer: "Suggested answer:", reportTranscriptProcessing: "Transcript is still being processed…", reportNoTranscript: "No transcript available for this meeting.", reportSearchTranscript: "Search the transcript…",
    reportNoHighlights: "No highlights detected for this meeting.", reportNoChapters: "No chapters detected.", reportDescriptions: "Descriptions", reportDownloadPdf: "PDF (print / save)", reportPlainText: "Plain text (.txt)", downloaded: "Downloaded",
    reportSpeaker: "Speaker", reportParticipant: "Participant", reportTalk: "talk", reportTone: "tone", reportWordsPerMinute: "wpm", reportPaceRecommended: "wpm · recommended range 130-175", reportNoPace: "No pace data for this meeting",
    reportFillerWords: "Filler words", reportClarityScore: "Clarity score", reportQuestionsAsked: "Questions asked", reportTalkBalance: "Talk-time balance",
    reportScoreGood: "Good", reportScoreOkay: "Okay", reportScoreFair: "Fair", reportScoreLow: "Low",
    translateReport: "Translate report", translatingReport: "Translating report…", reportTranslationFailed: "The translation could not be completed. The original report is still available.",
    showOriginalReport: "View original", translatedReportNotice: "Report translated into {language}", originalReportNotice: "Original report", pageLanguage: "Page language",
    reportSentimentPositive: "Positive", reportSentimentNeutral: "Neutral", reportSentimentNegative: "Negative",
    reportTimeLeft: "{time} left",
    editLabel: "Edit",
    kpiReadScore: "Overall meeting effectiveness: a blend of engagement and sentiment across the whole call. Higher is better.", kpiEngagement: "How actively people were involved: talking, asking and responding versus passively listening.",
    kpiSentiment: "The overall emotional tone of the conversation, from the positive versus negative language used.", kpiBalance: "How evenly talk time was shared between participants (100 = perfectly balanced).",
    kpiClarity: "How clearly people spoke: few filler words, a steady pace and easy-to-follow delivery.", kpiCharisma: "Speaker presence and persuasiveness: energy, confidence and delivery.",
    kpiFillerWords: "Share of words that are fillers (um, uh, you know). Lower is better.", kpiTalkingPace: "Average speaking speed in words per minute. 130-175 wpm is easiest to follow.",
    kpiQuestionsAsked: "How many real questions were asked: a sign of engagement and discovery.", kpiTalkBalance: "How evenly talk time was shared between participants (higher = more balanced).",
    viewReport: "View report", resendCode: "Resend code", backToGoogle: "Back to Google",
    sharedLinkUnavailable: "This shared report link is no longer available", linkInvalidOrRevoked: "The link may be invalid or was revoked by the owner.", loadingSharedReport: "Loading shared report…",
    sharedReportBadge: "Shared report · {role}", viewOnly: "view only", getOctoMeet: "Get OctoMeet",
    gmailNudgeMsg: "Activá el envío de reportes por email: reconectá tu cuenta de Google para conceder el permiso de Gmail (un solo click).", reconnectGoogle: "Reconectar Google", accountSettings: "Account Settings",
    calendarNudgeMsg: "OctoMeet can't see your Google Calendar, so the bot can't join your meetings on its own. Reconnect Google and tick the Calendar box on Google's screen.", calendarNudgeCta: "Give calendar access", schedulingSoon: "Scheduling links are coming soon.",
    botMailboxMsg: "The mailbox that sends report emails (octomeetnotetaker@gmail.com) is disconnected, so nobody gets reports by email. To fix it, open this link in an incognito window, sign in with that mailbox and tick every box. Pending emails go out on their own afterwards.", botMailboxCopy: "Copy link", botMailboxCopied: "Copied",
    planBilling: "Plan & Billing", addPeople2: "Add People", support: "Support",
    logOut: "Log Out", sendingBotToMeeting: "Sending OctoMeet to the meeting…", botJoiningMeeting: "OctoMeet is joining the meeting 🎥",
    pasteMeetingUrlPh: "Meet, Zoom or Teams link + Enter", addToFolder: "Add to Folder", searchFoldersPh: "Search folders...",
    createFolderTitle: "Create folder", createFolderNamed: "Create “{q}”", noFoldersYet: "No folders yet - type to create one.",
    cancel: "Cancel", save: "Save", share: "Share",
    download: "Download", renameReport2: "Rename Report", deleteReport2: "Delete Report",
    participants2: "Participants", copyEmails2: "Copy emails", noParticipantData2: "No participant data.",
    copyGuestEmails2: "Copy guest emails", emailGuests2: "Email guests", allSources: "All sources",
    allFoldersOpt: "All folders", allTypes2: "All types", completed2: "Completed",
    inProgress: "In progress", anytimeOpt: "Anytime", todayOpt: "Today",
    thisWeekOpt: "This week", thisMonthOpt: "This month", allReportsOpt: "All Reports",
    myReportsOpt: "My reports", ownedOrInvited: "Owned or invited to", recordedByOctomeet: "Recorded by OctoMeet", liveRecordingBanner: "OctoMeet is recording “{title}”{more} - the AI report will appear here automatically.", liveRecMore: " +{n} more",
    processingMeetingBanner: "Processing “{title}”… this updates automatically.", processingMeetingsBanner: "Processing {n} meetings… this updates automatically.",
    delayedProcessingBanner: "“{title}” is taking longer to process than expected. The report is not ready yet.", delayedProcessingMany: "{n} meetings are taking longer to process than expected. Their reports are not ready yet.",
    failedCapturesTitle: "Meetings that could not be completed", noFailedCapturesMatch: "No failed meetings match the selected filters.", savedRecording: "View saved recording", noCompletedReport: "Report unavailable", showAllFailures: "Show all {n}", showFewerFailures: "Show fewer", refreshBtn: "Refresh", newBadge: "NEW!",
    crmBannerMsg: "Connect your CRM to receive smart recommendations on when to advance your deals to the next stage.", addHubspot: "Add Hubspot", addSalesforce: "Add Salesforce",
    dismiss: "Dismiss", clearFilters: "Clear filters", deselectAll: "Deselect all",
    selectAll2: "Select all", nSelected: "{n} selected", noIncompleteMatch: "No in-progress meetings match “{q}”.",
    noMeetingsInProgress: "No meetings in progress. Live & processing meetings will appear here.", noReportsMatch: "No reports match “{q}”.", noReportsYet2: "No reports yet.",
    deleteReportConfirm: "Delete “{title}”? This permanently removes the report and its analysis. This can't be undone.", sectionComingSoon: "This section is coming soon. For now, the Reports screen is fully working.", goToReports: "Go to Reports",
    meetingPolicyHead: "Meeting Policy", meetingPolicyDesc: "Set organization-wide rules for how Octomeet joins, records, and shares meetings.", policyDefaultsNote: "These defaults apply to everyone in your workspace (octomeet.ai). Members can be allowed to override them below.",
    autoJoinMeetings: "Auto-Join meetings", recordingData: "Recording & Data", allowRecordingTranscription: "Allow recording & transcription",
    requireConsent: "Require participant consent", dataRetention: "Data retention", dataRetentionDesc: "How long meeting data is kept before automatic deletion.",
    days30: "30 days", keepForever: "Keep forever", notetakerDisplayName: "Notetaker display name",
    notetakerNameDesc: "The name the bot shows as when it joins your meetings.", permissions: "Permissions", allowExternalSharing: "Allow external report sharing",
    lockSettingsMembers: "Lock settings for members", createAccountTitle: "Create your OctoMeet AI account", signInTitle: "Sign in to OctoMeet AI",
    signupSubtitle: "It's free to get started - no credit card required.", signinSubtitle: "Welcome back. Choose how to continue.", continueWithGoogle: "Continue with Google",
    authNotAllowed: "This Google account does not have access to OctoMeet yet. Ask the person who invited you to add your email, then try again.", authFailed: "We could not sign you in. Please try again", pilotAccessNote: "OctoMeet is in a private pilot: sign in with the Google account that was given access. We only read your calendar.",
    calendarWhyTitle: "Why do we ask for your calendar?", calendarWhyBody: "OctoMeet only reads your Google Calendar (read-only) to find meetings with a Google Meet, Zoom or Teams link and send the notetaker. It never edits your events.",
    legalAgreePrefix: "By continuing, you agree to OctoMeet's", legalAnd: "and the", termsOfService: "Terms of Service", privacyPolicy: "Privacy Policy",
    accessTitle: "Pilot access", accessDesc: "Who can sign in to OctoMeet. Add an email or a whole company domain (@company.com). Members of the companies below already have access through their domain.",
    accessEntry: "Email or domain", accessEntryHint: "ana@company.com or @company.com", accessPlan: "Plan", accessNote: "Note (optional)", accessNoteHint: "e.g. Demo client", accessAdd: "Give access", accessAdded: "Access granted", accessNone: "No testers yet.",
    accessInvalidEntry: "Enter a valid email or company domain. Public domains like @gmail.com cannot be added whole.", accessPlanFree: "Free (60 min per meeting, 5 h/month)", accessPlanPro: "Pro", accessWholeDomain: "Whole domain", accessSignedIn: "Signed in as {name}", accessNotYet: "Has not signed in yet",
    accessPlanFor: "Plan for {entry}", accessRemove: "Remove access", accessRemoveFor: "Remove access for {entry}", accessRemoveConfirm: "Remove access for {entry}? They will be signed out. Their meetings are kept.",
    continueWithMicrosoft: "Continue with Microsoft", continueWithApple: "Continue with Apple", continueWithSSO: "Continue with SSO",
    emailPlaceholder: "name@company.com", createAccountBtn: "Create account", continueWithEmail: "Continue with email",
    newToOctomeet: "New to Octomeet?", createAnAccountLink: "Create an account", whyCalendarAccess: "Why does Octomeet need calendar access?",
    helpCenter: "Help Center", chatWithUs: "Chat with us", emailSupport: "Email support",
    whatsNew: "What's new", howCanWeHelp: "How can we help?", logoutConfirmTitle: "Log out of Octomeet?",
    logoutConfirmDesc: "You'll need to sign in again with Google to access your meetings and reports.", logout: "Log out", currentPlan: "Current Plan",
    comparePlans: "Compare plans", changePlan: "Change plan", createWorkspace: "Create a Workspace",
    cancelPlanConfirm: "Cancel your plan? You'll keep access until the end of the billing period.", cancelPlan: "Cancel plan", licenseUsage: "License Usage",
    addLicenses: "Add licenses", fileUploadCredits: "File Upload Credits", buyUploadCredits: "Buy file upload credits",
    paymentMethod: "Payment Method", updatePaymentMethod: "Update payment method", billingHistory: "Billing History",
    invoiceDate: "Invoice Date", description: "Description", billingPeriod: "Billing Period",
    plansPricing2: "Plans & Pricing", choosePlanHeading: "Choose the plan that fits your team", mostPopular: "Most Popular",
    navProfileAccount: "Profile & Account", navMeetingRecording: "Meeting Recording", navReportContent: "Report Content",
    navReportSharing: "Report Sharing", navSmartScheduler: "Smart Scheduler", navContactsGroups: "Contacts & Groups",
    navCustomVocabulary: "Custom Vocabulary", uploadPhoto: "Upload photo", defaultLanguage: "Default Language",
    addWordPlaceholder: "Add a word, name or term…", dubbedVideoReady: "Dubbed video ready", collapseVideo: "Collapse video",
    translatingSubtitles: "Translating subtitles…", playbackSpeed2: "Playback speed", speedNormal: "Normal",
    muteVolume: "Mute / volume", subtitlesTitle: "Subtitles", settingsTitle: "Settings (playback speed & overlays)",
    pipTitle: "Picture in picture (click the screen or this button to go back)", fullscreen: "Fullscreen", expandVideo: "Expand Video",
    jumpToMoment: "Jump to this moment in the video", sugSummarizeDecisions: "Summarize the key decisions", sugActionItemsOwners: "What are the action items and who owns them?",
    sugNextSteps: "What are the next steps?", sugOpenQuestions: "What questions were left open?", askOcto: "Ask Octo",
    askOctoEmptyState: "Ask anything about this meeting - Octo answers from the transcript & report.", octoThinking: "Octo is thinking…", presentation2: "Presentation",
    slides2: "Slides", images2: "Images", noImages2: "No images",
    aiImages2: "✨ AI images", aiImagesHint: "Generates a few images based on the meeting (slower, ~30s).", attach: "Attach",
    generating: "Generating…", generate: "Generate", availableWhenReportReady: "Available once the report is ready",
    generatePresentationTitle: "Generate a presentation from this meeting", askOctoPlaceholder: "Ask Octo anything…", roleViewerDesc: "Can view and download the detailed meeting report and metrics",
    roleEditorDesc: "Can view the full report, edit the notes and transcript, download, and share", removeAccess: "Remove Access", aiDocument: "AI Document",
    generateFreshVersion: "Generate a fresh version", regenerate: "Regenerate", generatingDocument: "Generating your document…",
    analyzingMeeting: "Analyzing the meeting and structuring it", followUpEmail: "Follow-up email", toLabel: "To",
    emailsCommaSeparated: "emails, comma separated", subject: "Subject", message: "Message",
    copy: "Copy", sendFromGmail: "Send from my Gmail", anyoneWithLink: "Anyone with the link can view",
    publicLinkDisabled: "Public link disabled - only people with access", reportEmailedTo: "Report emailed to {n} {people} ✓", reportSharedWith: "Report shared with {n} {people}",
    saved: "Saved",
    liveCoachTitle: "Octo Live Coach", premium: "Premium", liveCoachOnlyYou: "Live - only you can see this",
    liveCoachEnded: "Recommendations from the live meeting", liveCoachSummary: "So far",
    liveCoachListening: "Listening to the meeting. Recommendations will appear here when there is something useful.",
    liveCoachNone: "No recommendations were needed in this meeting.", liveCoachWaitingTranscript: "Waiting for the live transcript...",
    liveCoachReconnecting: "Reconnecting...", liveCoachDeep: "Deep check", liveCoachUseful: "Useful", liveCoachNotUseful: "Not useful",
    liveCoachPitch: "Get private, real-time recommendations while the meeting happens: unanswered questions, objections, agenda gaps and coaching on your delivery. Premium add-on, not included in any plan.",
    liveCoachGetAccess: "Request access", liveKindCoaching: "Coaching", liveKindAgenda: "Agenda", liveKindObjection: "Objection",
    liveKindQuestion: "Question", liveKindNextStep: "Next step", liveKindRisk: "Risk", liveSpeaker: "Speaker",
    liveCoachFloat: "Floating window", liveCoachFloatHint: "Opens a window that stays on top of your meeting, even if you switch tabs or apps", liveCoachInFloat: "Open in the floating window.", liveCoachBringBack: "Bring it back here", liveCoachExpand: "Expand", liveCoachMinimize: "Minimize", liveCoachTabTips: "Recommendations", liveCoachTabTranscript: "Transcript", liveCoachPopupBlocked: "Allow pop-ups for this site to open the floating window.",
    liveAddonPrice: "Premium add-on", liveAddonNote: "Not included in any plan. Works on top of any paid plan.",
    liveAddonF1: "Live transcript of the meeting", liveAddonF2: "Real-time recommendations only you can see",
    liveAddonF3: "Objections, unanswered questions and agenda gaps", liveAddonF4: "Live coaching on your delivery", liveAddonF5: "Running summary while the meeting happens",
    orgWelcome: "Welcome to {org}", orgSetupIntro: "Let's set up your company's meeting assistant. It takes a minute.",
    orgStepName: "What will your assistant be called?", orgStepNameDesc: "This is the name everyone sees when the bot joins your company's meetings.",
    orgStepLogo: "Add your company logo", orgStepLogoDesc: "It replaces the OctoMeet logo in the app for everyone at {org}. PNG, JPG or WEBP.",
    orgUploadLogo: "Upload logo", orgChangeLogo: "Change logo", orgRemoveLogo: "Remove", orgSkip: "Skip for now", orgNext: "Next", orgBack: "Back",
    orgFinish: "Finish setup", orgSaved: "Company settings saved", orgSaveError: "Could not save. Try again.", orgLogoType: "Use a PNG, JPG or WEBP image.",
    orgJoinedMeeting: "joined the meeting", orgPreview: "Preview", orgLockedName: "Set by {org}. Your company admin can change it.",
    navCompany: "Company", navCompanies: "Companies (admin)", orgBranding: "Company branding", orgBrandingDesc: "Assistant name and logo for everyone at {org}.",
    orgSave: "Save", orgAdminTitle: "Company accounts", orgAdminDesc: "Create a white-labeled OctoMeet for a client. Everyone who signs in with the company's email domain joins it; the admins name the assistant and upload the logo on first login.",
    orgName: "Company name", orgDomains: "Email domains", orgDomainsHint: "e.g. acme.com (comma separated)", orgAdmins: "Admin emails", orgAdminsHint: "comma separated",
    orgCreate: "Create company", orgCreated: "Company created", orgNone: "No companies yet.", orgSetupPending: "Setup pending", orgSetupDone: "Ready", orgPoweredBy: "powered by OctoMeet",
    orgUsageTitle: "Recording hours this month", orgUsageOf: "{used} of {pool} h used", orgUsageMeetings: "{n} meetings recorded. A meeting with several colleagues counts once.",
    orgUsageOverAllow: "Past the pool, meetings keep recording and extra hours are added in blocks of 100 h.", orgUsageOverBlock: "Past the pool, new meetings are not recorded until next month.",
    orgUsageRenews: "The pool renews on the 1st of each month.", orgTerms: "Contract terms", orgEditTerms: "Edit terms", orgNoPool: "No hour pool",
    orgHoursPool: "Hours per month (pool)", orgExtraHours: "Extra hours this month", orgOverage: "Past the pool", orgOverageAllow: "Keep recording, bill extra blocks", orgOverageBlock: "Stop recording",
    orgMemberPlan: "Members' plan", orgMemberPlanNone: "Don't change", orgTermsSave: "Save terms", orgTermsSaved: "Terms saved",
    orgDrive: "Video copy in Google Drive", orgDriveDesc: "Each recording's MP4 is uploaded to the company's shared drive, in a private folder per person.",
    orgDriveEnabled: "Upload every recording", orgDriveId: "Shared drive (ID or link)", orgDriveAttendees: "Also share each video with the company's attendees",
    orgDriveSave: "Save Drive", orgDriveSaved: "Drive saved", orgDriveInvalid: "Paste the shared drive's ID or link",
    // company admin console (Administración) + share levels
    orgAdmin: "Administration", oaSubtitle: "People, teams, folders and policies of {org}.",
    oaTabUsers: "Users", oaTabTeams: "Teams", oaTabFolders: "Folders", oaTabMeetings: "Meetings", oaTabPolicies: "Policies",
    oaAddUser: "Add a user", oaAddHint: "Only {domains} addresses. They join {org} with their first Google sign-in.", oaAdd: "Add",
    oaRole: "Role", oaRoleAdmin: "Admin", oaRoleMember: "Member", oaPerson: "Person", oaPending: "Invited, not signed in yet",
    oaDownloadCol: "Download", oaAlways: "Always", oaRemove: "Remove", oaRemoveTitle: "Remove {email}?",
    oaRemoveBody: "They lose access to {org} and its meetings and are signed out. Their own meetings stay in their account.",
    oaYou: "You", oaNoTeam: "No team", oaEditTeams: "Teams of {name}", oaSaved: "Saved", oaUserAdded: "User added",
    oaUsersActive: "Active", oaUsersInvitees: "Invitees", oaUsersDeactivated: "Deactivated",
    oaSearchUsersPh: "Search users by email",
    oaRestore: "Restore", oaRestored: "User restored",
    oaNoMatchUsers: "No users match your search.", oaNoInvitees: "No pending invitations.", oaNoDeactivated: "No deactivated users.",
    oaViewAccess: "View access", oaSharedCalls: "Shared calls", oaViewAll: "All meetings", oaViewOwnOnly: "Own only",
    oaNewTeam: "New team", oaTeamName: "Team name", oaAddMemberPh: "Add a member by email", oaDeleteTeam: "Delete team",
    oaNoTeamsYet: "No teams yet. Create one to group people by area, then give it access to folders.",
    oaSaveChanges: "Save changes", oaUnsaved: "Unsaved changes", oaNoMembersYet: "No members yet",
    oaFolderMode: "How meetings get their folder", oaModeAi: "Automatic (AI)",
    oaModeAiDesc: "OctoMeet files each meeting by topic. Each person sees only their own meetings; admins see everyone's.",
    oaModeManual: "Manual, defined by the company",
    oaModeManualDesc: "The company defines the folders. Each owner files their meetings, and the teams of a folder can open the meetings filed there.",
    oaNewFolder: "New folder", oaFolderName: "Folder name", oaFolderTeams: "Teams with access", oaDeleteFolder: "Delete folder",
    oaNoFoldersYet: "No folders yet.", oaNeedTeams: "Create teams first (Teams tab) to give them access to folders.",
    oaAllPeople: "Everyone", oaColMeeting: "Meeting", oaColOwner: "Owner", oaColFolder: "Folder", oaColDate: "Date",
    oaUnfiled: "No folder", oaNoMeetings: "No meetings match these filters.", oaFolderChanged: "Folder updated",
    oaDownloads: "Members can download", oaDownloadsDesc: "Video, transcript and documents. Admins can always download. You can change it per person in Users.",
    oaExternal: "Allow sharing outside the company",
    oaExternalDesc: "When off, nobody can send reports or links to people outside {domains}, and reports already shared outside stop opening.",
    oaPublicLinks: "Allow public links",
    oaPublicLinksDesc: "When off, nobody can set a link to \"Anyone with the link can view\"; new links default to Restricted and existing public links stop opening.",
    oaAutoJoin: "Auto-join by domain",
    oaAutoJoinDesc: "When on, anyone signing in with a {domains} address joins this workspace automatically. When off, only people you invite from Users join.",
    oaDefaultLink: "Default access for new share links",
    oaDefaultLinkDesc: "The level a freshly minted share link starts at. Users can still change their own link afterwards from the meeting's Share menu.",
    oaDefaultLinkRestricted: "Restricted (only people added)",
    oaDefaultLinkOrg: "Organization (anyone in the company)",
    oaDefaultLinkPublic: "Public (anyone with the link)",
    oaTeamPoliciesTitle: "Capture rules per team",
    oaTeamPoliciesDesc: "For each team, choose the bot behavior and visibility on External meetings (at least one outsider), Internal meetings (everyone in the company) and Unscheduled calls (no calendar invite). Lock a cell so team admins cannot override it.",
    oaTeamPoliciesHint: "Rules take effect on new meetings once enforcement ships. Admins can already configure the matrix.",
    oaKindExternal: "External meetings", oaKindInternal: "Internal meetings", oaKindUnscheduled: "Unscheduled",
    oaCapture: "Capture", oaVisibility: "Visibility", oaInherit: "Inherit",
    oaCapOn: "On", oaCapOptional: "Optional", oaCapOff: "Off",
    oaVisAll: "All teams", oaVisTeam: "Only this team", oaVisOff: "Hidden",
    oaLock: "Lock this setting", oaUnlock: "Unlock",
    captureHead: "How meetings are recorded",
    captureDesc: "Choose who records your meetings: the OctoMeet Chrome extension in your browser, the notetaker, or both.",
    captureHybrid: "Hybrid",
    captureHybridDesc: "In Google Meet, click the OctoMeet icon to record from your browser. If you don't within {n} min, the notetaker joins. Meetings you don't attend, and Zoom or Teams, are recorded by the notetaker. Without the extension, the notetaker records as always.",
    captureExtension: "Browser only",
    captureExtensionDesc: "The notetaker never joins. Only Google Meet calls you record with the extension are saved: Zoom, Teams and meetings you don't attend are not recorded.",
    captureBot: "Notetaker (recommended)",
    captureBotDesc: "The notetaker joins your meetings by itself. Nobody has to do anything.",
    captureByCompany: "Your company decides how meetings are recorded: {mode}.",
    captureWait: "Minutes to wait for the click before the notetaker joins",
    captureSaved: "Recording mode saved",
    botGuestCard: "So the notetaker joins without waiting in the lobby, allow OctoMeet to add it as a guest to the meetings you organize.",
    botGuestAllow: "Allow",
    botGuestLater: "Not now",
    botGuestSwitch: "Add the notetaker as a guest to my meetings",
    botGuestDesc: "In the Google Meet meetings you organize, OctoMeet adds {email} as a guest so it joins without asking. The other guests get no email.",
    botGuestNeedsGrant: "OctoMeet needs your permission to edit your calendar events.",
    recordedByBrowser: "Recorded from your browser",
    recordedByBrowserOther: "Recorded from the browser",
    recordedByNotetaker: "Recorded by the notetaker",
    zoomNotConnected: "Connect your Zoom in Settings to record Zoom meetings.",
    zoomReconnectNeeded: "Reconnect your Zoom in Settings to record Zoom meetings.",
    zoomSdkUnavailable: "Recording Zoom meetings is not available right now.",
    zoomSkippedBanner: "{n} Zoom meetings won't be recorded until you connect your Zoom.",
    connectZoom: "Connect Zoom",
    oaReadOnly: "Read only - meeting of {name}", oaMeetingUnavailable: "This meeting is not available.", oaBack: "Back",
    oaAdminsSee: "The admins of {org} can see your meetings. When the company uses its own folders, the teams of each folder can also see the meetings filed there.",
    oaErrOutside: "That email is not from the company domain", oaErrOtherCompany: "That person belongs to another company",
    oaErrLastAdmin: "The company needs at least one admin", oaErrSelf: "You cannot remove yourself", oaErrEmail: "Enter a valid email",
    oaErrDrive: "Paste the shared drive's ID or link", oaErrBusy: "Someone else is editing. Try again.", oaErrGeneric: "Could not save. Try again.",
    oaErrTooMany: "That is over the limit (50 teams, 100 folders, 500 people per team). Remove some first.",
    orgDriveManaged: "OctoMeet connected this shared drive. Write to us to change it.", orgDriveNotSet: "Not connected yet: OctoMeet connects your company's shared drive first.",
    oaErrForbidden: "Only company admins can open this page",
    shareWho: "Who gets the report after each meeting", shareMe: "Only me", shareDefaultBadge: "Default",
    shareMeDesc: "Only you get it. You can still share any report by hand.",
    shareOrg: "Participants from my organization", shareOrgDesc: "Attendees from {domain} also get the recap and access to the report.",
    shareExt: "Participants outside my organization",
    shareExtDesc: "Also clients, candidates and anyone outside {domain}. They get the full report by email.",
    shareExtOff: "Your company turned off sharing outside the organization.",
    extConfirmTitle: "Share outside your organization?",
    extConfirmLevel: "From now on, people outside {domain} who attend your meetings will get the full report by email, with the summary and the transcript.",
    extConfirmPeople: "These people are outside your organization: {emails}. They will see the full report.",
    extConfirmLink: "Anyone with the link, inside or outside your organization, will see the full report.",
    extConfirmCta: "Yes, share outside", extBlocked: "Your company does not allow sharing outside the organization: {emails}",
    externalTag: "External", companyFoldersNote: "Your company defines these folders.", orgFolderEmpty: "No meetings in this folder yet.",
    linkAccessTitle: "Link access", linkRestricted: "Restricted", linkRestrictedDesc: "Only people with access can open the link",
    linkOrg: "Anyone at {company} with the link", linkOrgDesc: "They sign in with their {company} Google account", linkYourCompany: "your company",
    linkPublic: "Anyone with the link", linkPublicDesc: "No sign-in, inside or outside your organization",
    linkNowRestricted: "Link restricted: only people with access can open it", linkNowOrg: "Anyone at {company} can open the link", linkSaveFailed: "Couldn't change the link access",
    linkCopiedRestricted: "Link copied. Only people with access can open it", linkCopiedOrg: "Link copied. People at {company} can open it after signing in",
    linkCopiedPublic: "Link copied. Anyone with it can view the report", linkCopyFailed: "Couldn't copy the link",
    linkSignInRestricted: "This report is restricted. Sign in with Google to check that you have access",
    linkSignInOrg: "Only people at {company} can open this report. Sign in with your {company} Google account",
    linkNoAccess: "{account} does not have access to this report. Ask the owner to share it with you, or switch accounts.",
    linkNotInOrg: "{account} is not part of {company}. Switch to your {company} account.",
  },
  es: {
    audioTranslation: "Traducción de audio", translatingAudio: "Traduciendo el audio a", dubKeepsVoices: "Voces con IA, mantiene cada orador", original: "Original",
    subtitles: "Subtítulos", off: "Desactivado", translatingSubs: "Traduciendo subtítulos…", play: "Reproducir", trailer: "Trailer", highlights: "Destacados", recording: "Grabación",
    settings: "Ajustes", playbackSpeed: "Velocidad de reproducción", showSpeakerNames: "Mostrar nombre del hablante", showMetricsOverlay: "Mostrar métricas en pantalla", showHighlightsOverlay: "Mostrar destacados en pantalla", autoplayClick: "Reproducir al hacer clic",
    recordingWillAppear: "La grabación aparecerá acá cuando se procese.",
    videoExpired: "Este video se guardó durante el plazo de tu plan y ya no está almacenado. La transcripción y el informe completo siguen acá.",
    audioOnly: "El video completo se guardó durante el plazo de tu plan. El audio, la transcripción y el informe completo siguen acá.",
    videoExpires: "El video completo queda acá hasta el {when}. Descargalo para guardarlo; el audio, la transcripción y el informe quedan.", downloadVideo: "Descargar video (MP4)",
    videoInDrive: "Hay una copia del video completo en el Google Drive de tu empresa.", openInDrive: "Ver en Drive",
    notes: "Notas", transcript: "Transcripción", deepDive: "Análisis profundo", coachingTab: "Coaching", highlightsTab: "Destacados", chaptersTopics: "Capítulos y temas", pitchAnalysis: "Análisis de pitch",
    summary: "Resumen", keyTakeaways: "Puntos clave", actionItems: "Tareas", nextSteps: "Próximos pasos", keyQuestions: "Preguntas clave", standard: "estándar", short: "corto",
    noSummary: "No hay resumen disponible para esta reunión.", noActionItems: "No se detectaron tareas.", noNextSteps: "No se detectaron próximos pasos.", noKeyQuestions: "No se detectaron preguntas clave.",
    markComplete: "Marcar como hecho", markIncomplete: "Marcar como pendiente",
    participationTalk: "Participación (tiempo de habla)", scores: "Puntajes", sentimentOverTime: "Sentimiento en el tiempo", notEnoughSentiment: "No hay datos suficientes para la línea de sentimiento.",
    readScore: "Octo Score", engagement: "Participación", sentiment: "Sentimiento", balance: "Balance", clarity: "Claridad", charisma: "Carisma",
    strengths: "Fortalezas", areasToImprove: "A mejorar", tips: "Consejos", talkingPace: "Ritmo al hablar", impact: "Impacto", perSpeaker: "Desglose por orador",
    pitchOverall: "Pitch general", pitchWhatWorked: "Qué funcionó", pitchImprove: "Cómo mejorarlo", pitchNextTime: "Decí esto la próxima", pitchNoData: "No hay suficiente contenido hablado para analizar el pitch.", pitchIntro: "Coaching de pitch con IA por orador, basado en mejores prácticas de presentación y persuasión.",
    searchMCP: "Buscar reunión, empresa o persona…", analytics: "Analytics", aiDoc: "AI Doc", presentation: "Presentación", refresh: "Actualizar",
    autoShareParticipants: "Compartir automáticamente con participantes de mi organización", autoShareOnMsg: "Los reportes se enviarán automáticamente a los participantes de tu organización", autoShareOffMsg: "Se desactivó el compartir automático con participantes",
    selMeetingsAnalytics: "Seleccioná una o más reuniones para ver analytics.", selMeetingsDoc: "Seleccioná una o más reuniones para generar un documento.", selMeetingsPres: "Seleccioná una o más reuniones para generar una presentación.",
    participants: "Participantes", copyEmails: "Copiar emails", copyGuestEmails: "Copiar emails de invitados", emailGuests: "Enviar email a invitados", noParticipantData: "Sin datos de participantes.", noEmailOnFile: "sin email registrado", invitedDidntJoin: "Invitado - no se unió",
    dateCustom: "Personalizado", dateApply: "Aplicar", dateClear: "Limpiar", dateStart: "Fecha inicial", dateEnd: "Fecha final",
    openDoc: "Abrir doc", openSlides: "Abrir slides", newSlides: "Nueva", docTipShort: "Doc pulido en PDF / Word de esta reunión.",
    allTypes: "Todos los tipos", completed: "Completados", inProgressF: "En progreso", noReportsYet: "Todavía no hay reportes.", renameReport: "Renombrar reporte", deleteReport: "Eliminar reporte", selectAll: "Seleccionar todo",
    slides: "Diapositivas", theme: "Tema", images: "Imágenes", noImages: "Sin imágenes", aiImages: "✨ Imágenes IA", customColor: "Color personalizado", pickColor: "Elegí tu color de acento", lightBg: "Claro", darkBg: "Oscuro",
    pickColors: "Paleta personalizada", bgColor: "Color de fondo", accentColor: "Color de acento",
    // hardcoded-string sweep
    statusScheduled: "🗓️ OctoMeet está programado para unirse a esta reunión y empezará a grabar automáticamente en el horario de inicio.", statusJoining: "🔄 OctoMeet se está uniendo a la reunión ahora. Admitilo desde la sala de espera para empezar a grabar.", statusInCall: "🟡 OctoMeet está en la reunión. La grabación va a empezar una vez que se permita.",
    statusRecording: "🔴 OctoMeet está grabando en vivo. Tu reporte con IA va a aparecer acá automáticamente cuando termine la reunión.", statusProcessing: "⏳ Procesando esta reunión. La grabación y el informe aparecerán cuando estén disponibles.", octoMeetScore: "Octo Score",
    octoMeetScoreTip: "qué tan efectiva fue la reunión, combinando el sentimiento y el engagement en tiempo real.", badgeScheduled: "Programada", badgeJoining: "Uniéndose…",
    badgeInCall: "En llamada", badgeRecording: "Grabando", badgeProcessing: "Procesando reporte…",
    badgeFailed: "Falló", signInToViewReport: "Iniciá sesión para ver este reporte", reportRestrictedContinue: "Este reporte es restringido. Continuá con la cuenta con la que se compartió",
    redirecting: "Redirigiendo…", emailMeCodeInstead: "Enviame un código por email", enter6DigitCode: "Ingresá el código de 6 dígitos que enviamos a",
    shareInvitedEmail: "el correo invitado", shareYourEmail: "tu correo", shareCodeSent: "Enviamos un código de 6 dígitos a {email}", shareCodeSendFailed: "No se pudo enviar el código. Intentá nuevamente.",
    shareCodeRequired: "Ingresá el código de 6 dígitos", shareCodeExpired: "El código venció. Pulsá Reenviar código.", shareCodeIncorrect: "Código incorrecto", shareVerificationFailed: "No se pudo verificar el código. Intentá nuevamente.",
    shareWrongAccount: "{account} no tiene acceso. Este reporte se compartió con {invited}. Cambiá de cuenta o usá el código por correo de abajo.", or: "o",
    reportSuggestedAnswer: "Respuesta sugerida:", reportTranscriptProcessing: "La transcripción todavía se está procesando…", reportNoTranscript: "No hay transcripción disponible para esta reunión.", reportSearchTranscript: "Buscar en la transcripción…",
    reportNoHighlights: "No se detectaron momentos destacados en esta reunión.", reportNoChapters: "No se detectaron capítulos.", reportDescriptions: "Descripciones", reportDownloadPdf: "PDF (imprimir / guardar)", reportPlainText: "Texto sin formato (.txt)", downloaded: "Descargado",
    reportSpeaker: "Orador", reportParticipant: "Participante", reportTalk: "participación", reportTone: "tono", reportWordsPerMinute: "ppm", reportPaceRecommended: "ppm · rango recomendado de 130 a 175", reportNoPace: "No hay datos de ritmo de habla para esta reunión",
    reportFillerWords: "Muletillas", reportClarityScore: "Puntuación de claridad", reportQuestionsAsked: "Preguntas realizadas", reportTalkBalance: "Equilibrio del tiempo de habla",
    reportScoreGood: "Bueno", reportScoreOkay: "Aceptable", reportScoreFair: "Regular", reportScoreLow: "Bajo",
    translateReport: "Traducir reporte", translatingReport: "Traduciendo reporte…", reportTranslationFailed: "No se pudo completar la traducción. El reporte original sigue disponible.",
    showOriginalReport: "Ver original", translatedReportNotice: "Reporte traducido al {language}", originalReportNotice: "Reporte original", pageLanguage: "Idioma de la página",
    reportSentimentPositive: "Positivo", reportSentimentNeutral: "Neutral", reportSentimentNegative: "Negativo",
    reportTimeLeft: "Quedan {time}",
    editLabel: "Editar",
    kpiReadScore: "Efectividad general de la reunión: combina la participación y el tono de toda la conversación. Cuanto más alto, mejor.", kpiEngagement: "Qué tan activamente participaron las personas: hablar, preguntar y responder, en lugar de escuchar pasivamente.",
    kpiSentiment: "El tono emocional general de la conversación, según el lenguaje positivo o negativo utilizado.", kpiBalance: "Qué tan equitativamente se repartió el tiempo de habla entre los participantes (100 = equilibrio perfecto).",
    kpiClarity: "Qué tan claramente hablaron las personas: pocas muletillas, un ritmo constante y una exposición fácil de seguir.", kpiCharisma: "Presencia y capacidad de persuasión del orador: energía, confianza y forma de expresarse.",
    kpiFillerWords: "Proporción de palabras de relleno o muletillas (eh, em, este). Cuanto más bajo, mejor.", kpiTalkingPace: "Velocidad media del habla en palabras por minuto. Entre 130 y 175 ppm resulta más fácil de seguir.",
    kpiQuestionsAsked: "Cuántas preguntas reales se hicieron: una señal de participación y exploración.", kpiTalkBalance: "Qué tan equitativamente se repartió el tiempo de habla entre los participantes (más alto = mayor equilibrio).",
    viewReport: "Ver reporte", resendCode: "Reenviar código", backToGoogle: "Volver a Google",
    sharedLinkUnavailable: "Este link de reporte compartido ya no está disponible", linkInvalidOrRevoked: "El link puede ser inválido o fue revocado por el dueño.", loadingSharedReport: "Cargando reporte compartido…",
    sharedReportBadge: "Reporte compartido · {role}", viewOnly: "solo lectura", getOctoMeet: "Obtené OctoMeet",
    gmailNudgeMsg: "Activá el envío de reportes por email: reconectá tu cuenta de Google para conceder el permiso de Gmail (un solo click).", reconnectGoogle: "Reconectar Google", accountSettings: "Configuración de la cuenta",
    calendarNudgeMsg: "OctoMeet no puede ver tu Google Calendar, así que el bot no puede unirse solo a tus reuniones. Reconectá Google y marcá la casilla del calendario en la pantalla de Google.", calendarNudgeCta: "Dar acceso al calendario", schedulingSoon: "Los links de agenda llegan pronto.",
    botMailboxMsg: "El buzón que envía los reportes por mail (octomeetnotetaker@gmail.com) está desconectado, así que nadie recibe los reportes por mail. Para arreglarlo, abrí este link en una ventana de incógnito, entrá con ese buzón y marcá todas las casillas. Los mails pendientes salen solos después.", botMailboxCopy: "Copiar link", botMailboxCopied: "Copiado",
    planBilling: "Plan y facturación", addPeople2: "Agregar personas", support: "Soporte",
    logOut: "Cerrar sesión", sendingBotToMeeting: "Enviando OctoMeet a la reunión…", botJoiningMeeting: "OctoMeet se está uniendo a la reunión 🎥",
    pasteMeetingUrlPh: "Enlace de Meet, Zoom o Teams + Enter", addToFolder: "Agregar a carpeta", searchFoldersPh: "Buscar carpetas...",
    createFolderTitle: "Crear carpeta", createFolderNamed: "Crear \"{q}\"", noFoldersYet: "No hay carpetas todavía - escribí para crear una.",
    cancel: "Cancelar", save: "Guardar", share: "Compartir",
    download: "Descargar", renameReport2: "Renombrar reporte", deleteReport2: "Eliminar reporte",
    participants2: "Participantes", copyEmails2: "Copiar emails", noParticipantData2: "Sin datos de participantes.",
    copyGuestEmails2: "Copiar emails de invitados", emailGuests2: "Enviar email a invitados", allSources: "Todas las fuentes",
    allFoldersOpt: "Todas las carpetas", allTypes2: "Todos los tipos", completed2: "Completado",
    inProgress: "En progreso", anytimeOpt: "Cualquier momento", todayOpt: "Hoy",
    thisWeekOpt: "Esta semana", thisMonthOpt: "Este mes", allReportsOpt: "Todos los reportes",
    myReportsOpt: "Mis reportes", ownedOrInvited: "Propios o invitado", recordedByOctomeet: "Grabado por OctoMeet", liveRecordingBanner: "OctoMeet está grabando \"{title}\"{more} - el reporte con IA aparecerá acá automáticamente.", liveRecMore: " +{n} más",
    processingMeetingBanner: "Procesando “{title}”… esto se actualiza automáticamente.", processingMeetingsBanner: "Procesando {n} reuniones… esto se actualiza automáticamente.",
    delayedProcessingBanner: "“{title}” está demorando más de lo esperado. El informe todavía no está listo.", delayedProcessingMany: "{n} reuniones están demorando más de lo esperado. Sus informes todavía no están listos.",
    failedCapturesTitle: "Reuniones que no se pudieron completar", noFailedCapturesMatch: "No hay reuniones fallidas que coincidan con los filtros seleccionados.", savedRecording: "Ver grabación guardada", noCompletedReport: "Informe no disponible", showAllFailures: "Ver las {n}", showFewerFailures: "Ver menos", refreshBtn: "Actualizar", newBadge: "NUEVO!",
    crmBannerMsg: "Conectá tu CRM para recibir recomendaciones inteligentes sobre cuándo avanzar tus oportunidades a la siguiente etapa.", addHubspot: "Agregar HubSpot", addSalesforce: "Agregar Salesforce",
    dismiss: "Descartar", clearFilters: "Limpiar filtros", deselectAll: "Deseleccionar todo",
    selectAll2: "Seleccionar todo", nSelected: "{n} seleccionados", noIncompleteMatch: "No hay reuniones en progreso que coincidan con \"{q}\".",
    noMeetingsInProgress: "No hay reuniones en progreso. Las reuniones en vivo y en procesamiento aparecerán acá.", noReportsMatch: "No hay reportes que coincidan con \"{q}\".", noReportsYet2: "No hay reportes todavía.",
    deleteReportConfirm: "¿Eliminar \"{title}\"? Esto elimina permanentemente el reporte y su análisis. No se puede deshacer.", sectionComingSoon: "Esta sección estará disponible pronto. Por ahora, la pantalla de Reportes funciona completamente.", goToReports: "Ir a Reportes",
    meetingPolicyHead: "Politica de reuniones", meetingPolicyDesc: "Configura reglas para toda la organizacion sobre como Octomeet se une, graba y comparte reuniones.", policyDefaultsNote: "Estos valores por defecto aplican a todos en tu espacio de trabajo (octomeet.ai). Se les puede permitir a los miembros anularlos abajo.",
    autoJoinMeetings: "Unirse a reuniones automaticamente", recordingData: "Grabacion y datos", allowRecordingTranscription: "Permitir grabacion y transcripcion",
    requireConsent: "Requerir consentimiento de los participantes", dataRetention: "Retencion de datos", dataRetentionDesc: "Cuanto tiempo se conservan los datos de la reunion antes de la eliminacion automatica.",
    days30: "30 dias", keepForever: "Conservar para siempre", notetakerDisplayName: "Nombre visible del tomador de notas",
    notetakerNameDesc: "El nombre que muestra el bot cuando se une a tus reuniones.", permissions: "Permisos", allowExternalSharing: "Permitir compartir reportes externamente",
    lockSettingsMembers: "Bloquear la configuracion para los miembros", createAccountTitle: "Crea tu cuenta de OctoMeet AI", signInTitle: "Inicia sesion en OctoMeet AI",
    signupSubtitle: "Empezar es gratis - no se necesita tarjeta de credito.", signinSubtitle: "Bienvenido de nuevo. Elegi como continuar.", continueWithGoogle: "Continuar con Google",
    authNotAllowed: "Esta cuenta de Google todavía no tiene acceso a OctoMeet. Pedile a quien te invitó que agregue tu email y volvé a intentar.", authFailed: "No pudimos iniciar tu sesión. Probá de nuevo", pilotAccessNote: "OctoMeet está en un piloto privado: entrá con la cuenta de Google que recibió acceso. Solo leemos tu calendario.",
    calendarWhyTitle: "¿Por qué pedimos tu calendario?", calendarWhyBody: "OctoMeet solo lee tu Google Calendar (solo lectura) para encontrar reuniones con link de Google Meet, Zoom o Teams y enviar al notetaker. Nunca modifica tus eventos.",
    legalAgreePrefix: "Al continuar, aceptás los", legalAnd: "y la", termsOfService: "Términos del servicio", privacyPolicy: "Política de privacidad",
    accessTitle: "Acceso al piloto", accessDesc: "Quién puede entrar a OctoMeet. Agregá un email o el dominio completo de una empresa (@empresa.com). Los miembros de las empresas de abajo ya tienen acceso por su dominio.",
    accessEntry: "Email o dominio", accessEntryHint: "ana@empresa.com o @empresa.com", accessPlan: "Plan", accessNote: "Nota (opcional)", accessNoteHint: "Ej: cliente de la demo", accessAdd: "Dar acceso", accessAdded: "Acceso otorgado", accessNone: "Todavía no hay testers.",
    accessInvalidEntry: "Ingresá un email o un dominio de empresa válido. Los dominios públicos como @gmail.com no se pueden agregar completos.", accessPlanFree: "Free (60 min por reunión, 5 h/mes)", accessPlanPro: "Pro", accessWholeDomain: "Dominio completo", accessSignedIn: "Entró como {name}", accessNotYet: "Todavía no entró",
    accessPlanFor: "Plan de {entry}", accessRemove: "Quitar acceso", accessRemoveFor: "Quitar acceso a {entry}", accessRemoveConfirm: "¿Quitar el acceso a {entry}? Se va a cerrar su sesión. Sus reuniones se conservan.",
    continueWithMicrosoft: "Continuar con Microsoft", continueWithApple: "Continuar con Apple", continueWithSSO: "Continuar con SSO",
    emailPlaceholder: "nombre@empresa.com", createAccountBtn: "Crear cuenta", continueWithEmail: "Continuar con correo",
    newToOctomeet: "Sos nuevo en Octomeet?", createAnAccountLink: "Crea una cuenta", whyCalendarAccess: "Por que Octomeet necesita acceso al calendario?",
    helpCenter: "Centro de ayuda", chatWithUs: "Chatea con nosotros", emailSupport: "Soporte por correo",
    whatsNew: "Novedades", howCanWeHelp: "Como podemos ayudarte?", logoutConfirmTitle: "Cerrar sesion en Octomeet?",
    logoutConfirmDesc: "Vas a tener que iniciar sesion de nuevo con Google para acceder a tus reuniones y reportes.", logout: "Cerrar sesion", currentPlan: "Plan actual",
    comparePlans: "Comparar planes", changePlan: "Cambiar plan", createWorkspace: "Crear un espacio de trabajo",
    cancelPlanConfirm: "Cancelar tu plan? Vas a conservar el acceso hasta el final del periodo de facturacion.", cancelPlan: "Cancelar plan", licenseUsage: "Uso de licencias",
    addLicenses: "Agregar licencias", fileUploadCredits: "Creditos de subida de archivos", buyUploadCredits: "Comprar creditos de subida de archivos",
    paymentMethod: "Metodo de pago", updatePaymentMethod: "Actualizar metodo de pago", billingHistory: "Historial de facturacion",
    invoiceDate: "Fecha de factura", description: "Descripcion", billingPeriod: "Periodo de facturacion",
    plansPricing2: "Planes y precios", choosePlanHeading: "Elegi el plan que se adapta a tu equipo", mostPopular: "Mas popular",
    navProfileAccount: "Perfil y cuenta", navMeetingRecording: "Grabacion de reuniones", navReportContent: "Contenido del reporte",
    navReportSharing: "Compartir reportes", navSmartScheduler: "Agendador inteligente", navContactsGroups: "Contactos y grupos",
    navCustomVocabulary: "Vocabulario personalizado", uploadPhoto: "Subir foto", defaultLanguage: "Idioma predeterminado",
    addWordPlaceholder: "Agrega una palabra, nombre o termino...", dubbedVideoReady: "Video doblado listo", collapseVideo: "Contraer video",
    translatingSubtitles: "Traduciendo subtitulos...", playbackSpeed2: "Velocidad de reproduccion", speedNormal: "Normal",
    muteVolume: "Silenciar / volumen", subtitlesTitle: "Subtitulos", settingsTitle: "Ajustes (velocidad y superposiciones)",
    pipTitle: "Imagen en imagen (clickea la pantalla o este boton para volver)", fullscreen: "Pantalla completa", expandVideo: "Expandir video",
    jumpToMoment: "Saltar a este momento del video", sugSummarizeDecisions: "Resumi las decisiones clave", sugActionItemsOwners: "Cuales son los action items y quien esta a cargo?",
    sugNextSteps: "Cuales son los proximos pasos?", sugOpenQuestions: "Que preguntas quedaron abiertas?", askOcto: "Preguntale a Octo",
    askOctoEmptyState: "Pregunta lo que quieras sobre esta reunion - Octo responde desde la transcripcion y el reporte.", octoThinking: "Octo esta pensando...", presentation2: "Presentacion",
    slides2: "Diapositivas", images2: "Imagenes", noImages2: "Sin imagenes",
    aiImages2: "✨ Imagenes con IA", aiImagesHint: "Genera algunas imagenes basadas en la reunion (mas lento, ~30s).", attach: "Adjuntar",
    generating: "Generando...", generate: "Generar", availableWhenReportReady: "Disponible cuando el reporte este listo",
    generatePresentationTitle: "Genera una presentacion desde esta reunion", askOctoPlaceholder: "Preguntale cualquier cosa a Octo...", roleViewerDesc: "Puede ver y descargar el reporte detallado de la reunion y las metricas",
    roleEditorDesc: "Puede ver el reporte completo, editar las notas y la transcripcion, descargar y compartir", removeAccess: "Quitar acceso", aiDocument: "Documento con IA",
    generateFreshVersion: "Genera una version nueva", regenerate: "Regenerar", generatingDocument: "Generando tu documento...",
    analyzingMeeting: "Analizando la reunion y estructurandola", followUpEmail: "Email de seguimiento", toLabel: "Para",
    emailsCommaSeparated: "emails, separados por coma", subject: "Asunto", message: "Mensaje",
    copy: "Copiar", sendFromGmail: "Enviar desde mi Gmail", anyoneWithLink: "Cualquiera con el link puede ver",
    publicLinkDisabled: "Link publico deshabilitado - solo gente con acceso", reportEmailedTo: "Reporte enviado por email a {n} {people} ✓", reportSharedWith: "Reporte compartido con {n} {people}",
    saved: "Guardado",
    liveCoachTitle: "Octo Live Coach", premium: "Premium", liveCoachOnlyYou: "En vivo - solo lo ves vos",
    liveCoachEnded: "Recomendaciones de la reunión en vivo", liveCoachSummary: "Hasta ahora",
    liveCoachListening: "Escuchando la reunión. Las recomendaciones aparecen acá cuando haya algo útil.",
    liveCoachNone: "En esta reunión no hizo falta ninguna recomendación.", liveCoachWaitingTranscript: "Esperando la transcripción en vivo...",
    liveCoachReconnecting: "Reconectando...", liveCoachDeep: "Análisis profundo", liveCoachUseful: "Útil", liveCoachNotUseful: "No útil",
    liveCoachPitch: "Recibí recomendaciones privadas en tiempo real mientras pasa la reunión: preguntas sin responder, objeciones, temas pendientes y coaching sobre cómo estás hablando. Complemento premium, no incluido en ningún plan.",
    liveCoachGetAccess: "Pedir acceso", liveKindCoaching: "Coaching", liveKindAgenda: "Agenda", liveKindObjection: "Objeción",
    liveKindQuestion: "Pregunta", liveKindNextStep: "Próximo paso", liveKindRisk: "Riesgo", liveSpeaker: "Participante",
    liveCoachFloat: "Ventana flotante", liveCoachFloatHint: "Abre una ventana que queda arriba de tu reunión, aunque cambies de pestaña o de app", liveCoachInFloat: "Abierto en la ventana flotante.", liveCoachBringBack: "Traerlo de vuelta acá", liveCoachExpand: "Agrandar", liveCoachMinimize: "Minimizar", liveCoachTabTips: "Recomendaciones", liveCoachTabTranscript: "Transcripción", liveCoachPopupBlocked: "Permití las ventanas emergentes de este sitio para abrir la ventana flotante.",
    liveAddonPrice: "Complemento premium", liveAddonNote: "No incluido en ningún plan. Se suma a cualquier plan pago.",
    liveAddonF1: "Transcripción en vivo de la reunión", liveAddonF2: "Recomendaciones en tiempo real que solo ves vos",
    liveAddonF3: "Objeciones, preguntas sin responder y temas pendientes", liveAddonF4: "Coaching en vivo sobre cómo hablás", liveAddonF5: "Resumen que se actualiza durante la reunión",
    orgWelcome: "Bienvenido a {org}", orgSetupIntro: "Configuremos el asistente de reuniones de tu empresa. Lleva un minuto.",
    orgStepName: "¿Cómo se va a llamar tu asistente?", orgStepNameDesc: "Es el nombre que todos ven cuando el bot se une a las reuniones de tu empresa.",
    orgStepLogo: "Subí el logo de tu empresa", orgStepLogoDesc: "Reemplaza el logo de OctoMeet en la app para todos en {org}. PNG, JPG o WEBP.",
    orgUploadLogo: "Subir logo", orgChangeLogo: "Cambiar logo", orgRemoveLogo: "Quitar", orgSkip: "Saltear por ahora", orgNext: "Siguiente", orgBack: "Atrás",
    orgFinish: "Terminar", orgSaved: "Configuración de la empresa guardada", orgSaveError: "No se pudo guardar. Probá de nuevo.", orgLogoType: "Usá una imagen PNG, JPG o WEBP.",
    orgJoinedMeeting: "se unió a la reunión", orgPreview: "Vista previa", orgLockedName: "Lo define {org}. Lo puede cambiar el admin de tu empresa.",
    navCompany: "Empresa", navCompanies: "Empresas (admin)", orgBranding: "Marca de la empresa", orgBrandingDesc: "Nombre del asistente y logo para todos en {org}.",
    orgSave: "Guardar", orgAdminTitle: "Cuentas de empresa", orgAdminDesc: "Creá un OctoMeet con la marca de un cliente. Todos los que entren con el dominio de email de la empresa quedan adentro; los admins eligen el nombre del asistente y suben el logo la primera vez que entran.",
    orgName: "Nombre de la empresa", orgDomains: "Dominios de email", orgDomainsHint: "ej. acme.com (separados por coma)", orgAdmins: "Emails de los admins", orgAdminsHint: "separados por coma",
    orgCreate: "Crear empresa", orgCreated: "Empresa creada", orgNone: "Todavía no hay empresas.", orgSetupPending: "Falta configurar", orgSetupDone: "Lista", orgPoweredBy: "con tecnología de OctoMeet",
    orgUsageTitle: "Horas de grabación de este mes", orgUsageOf: "{used} de {pool} h usadas", orgUsageMeetings: "{n} reuniones grabadas. Una reunión con varias personas de la empresa cuenta una sola vez.",
    orgUsageOverAllow: "Si se supera la bolsa, las reuniones se siguen grabando y se suman horas adicionales en bloques de 100 h.", orgUsageOverBlock: "Si se supera la bolsa, las nuevas reuniones no se graban hasta el mes que viene.",
    orgUsageRenews: "La bolsa se renueva el día 1 de cada mes.", orgTerms: "Condiciones del contrato", orgEditTerms: "Editar condiciones", orgNoPool: "Sin bolsa de horas",
    orgHoursPool: "Horas por mes (bolsa)", orgExtraHours: "Horas adicionales este mes", orgOverage: "Al superar la bolsa", orgOverageAllow: "Seguir grabando y facturar bloques extra", orgOverageBlock: "Dejar de grabar",
    orgMemberPlan: "Plan de los miembros", orgMemberPlanNone: "No cambiar", orgTermsSave: "Guardar condiciones", orgTermsSaved: "Condiciones guardadas",
    orgDrive: "Copia del video en Google Drive", orgDriveDesc: "El MP4 de cada grabación se sube a la unidad compartida de la empresa, en una carpeta privada por persona.",
    orgDriveEnabled: "Subir todas las grabaciones", orgDriveId: "Unidad compartida (ID o link)", orgDriveAttendees: "Compartir también cada video con los participantes de la empresa",
    orgDriveSave: "Guardar Drive", orgDriveSaved: "Drive guardado", orgDriveInvalid: "Pegá el ID o el link de la unidad compartida",
    // consola de administración de la empresa + niveles para compartir
    orgAdmin: "Administración", oaSubtitle: "Personas, equipos, carpetas y políticas de {org}.",
    oaTabUsers: "Usuarios", oaTabTeams: "Equipos", oaTabFolders: "Carpetas", oaTabMeetings: "Reuniones", oaTabPolicies: "Políticas",
    oaAddUser: "Agregar usuario", oaAddHint: "Solo direcciones de {domains}. Entran a {org} con su primer inicio de sesión con Google.", oaAdd: "Agregar",
    oaRole: "Rol", oaRoleAdmin: "Administrador", oaRoleMember: "Miembro", oaPerson: "Persona", oaPending: "Invitado, todavía no inició sesión",
    oaDownloadCol: "Descarga", oaAlways: "Siempre", oaRemove: "Quitar", oaRemoveTitle: "¿Quitar a {email}?",
    oaRemoveBody: "Pierde el acceso a {org} y a sus reuniones, y se cierra su sesión. Sus propias reuniones quedan en su cuenta.",
    oaYou: "Vos", oaNoTeam: "Sin equipo", oaEditTeams: "Equipos de {name}", oaSaved: "Guardado", oaUserAdded: "Usuario agregado",
    oaUsersActive: "Activos", oaUsersInvitees: "Invitados", oaUsersDeactivated: "Desactivados",
    oaSearchUsersPh: "Buscar usuarios por email",
    oaRestore: "Restaurar", oaRestored: "Usuario restaurado",
    oaNoMatchUsers: "Ningún usuario coincide con tu búsqueda.", oaNoInvitees: "No hay invitaciones pendientes.", oaNoDeactivated: "No hay usuarios desactivados.",
    oaViewAccess: "Acceso a reuniones", oaSharedCalls: "Compartidas", oaViewAll: "Todas", oaViewOwnOnly: "Solo propias",
    oaNewTeam: "Nuevo equipo", oaTeamName: "Nombre del equipo", oaAddMemberPh: "Agregar miembro por email", oaDeleteTeam: "Eliminar equipo",
    oaNoTeamsYet: "Todavía no hay equipos. Creá uno para agrupar personas por área y después dale acceso a carpetas.",
    oaSaveChanges: "Guardar cambios", oaUnsaved: "Cambios sin guardar", oaNoMembersYet: "Todavía sin miembros",
    oaFolderMode: "Cómo se asigna la carpeta de cada reunión", oaModeAi: "Automática (IA)",
    oaModeAiDesc: "OctoMeet archiva cada reunión según su tema. Cada persona ve solo sus reuniones; los administradores ven las de todos.",
    oaModeManual: "Manual, definida por la empresa",
    oaModeManualDesc: "La empresa define las carpetas. Cada dueño archiva sus reuniones, y los equipos de una carpeta pueden abrir las reuniones archivadas ahí.",
    oaNewFolder: "Nueva carpeta", oaFolderName: "Nombre de la carpeta", oaFolderTeams: "Equipos con acceso", oaDeleteFolder: "Eliminar carpeta",
    oaNoFoldersYet: "Todavía no hay carpetas.", oaNeedTeams: "Primero creá equipos (pestaña Equipos) para darles acceso a las carpetas.",
    oaAllPeople: "Todas las personas", oaColMeeting: "Reunión", oaColOwner: "Dueño", oaColFolder: "Carpeta", oaColDate: "Fecha",
    oaUnfiled: "Sin carpeta", oaNoMeetings: "No hay reuniones con estos filtros.", oaFolderChanged: "Carpeta actualizada",
    oaDownloads: "Los miembros pueden descargar", oaDownloadsDesc: "Video, transcripción y documentos. Los administradores siempre pueden descargar. Se puede cambiar por persona en Usuarios.",
    oaExternal: "Permitir compartir fuera de la empresa",
    oaExternalDesc: "Si está apagado, nadie puede enviar reportes ni links a personas fuera de {domains}, y los reportes ya compartidos afuera dejan de abrirse.",
    oaPublicLinks: "Permitir links públicos",
    oaPublicLinksDesc: "Si está apagado, nadie puede poner un link en \"Cualquiera con el link puede ver\"; los nuevos links quedan como Restringidos y los públicos ya existentes dejan de abrirse.",
    oaAutoJoin: "Entrada automática por dominio",
    oaAutoJoinDesc: "Si está activo, cualquier persona que inicie sesión con una dirección de {domains} entra a este workspace automáticamente. Si está apagado, solo entran las personas que invitás desde Usuarios.",
    oaDefaultLink: "Nivel por defecto de los links nuevos",
    oaDefaultLinkDesc: "Nivel con el que arranca un link recién creado. Después cada persona puede cambiarlo desde el menú Compartir de su reunión.",
    oaDefaultLinkRestricted: "Restringido (solo personas agregadas)",
    oaDefaultLinkOrg: "Organización (cualquiera de la empresa)",
    oaDefaultLinkPublic: "Público (cualquiera con el link)",
    oaTeamPoliciesTitle: "Reglas de captura por equipo",
    oaTeamPoliciesDesc: "Para cada equipo, elegí el comportamiento del bot y la visibilidad en reuniones Externas (al menos una persona de afuera), Internas (todos de la empresa) y No agendadas (sin invitación de calendario). Bloqueá una celda para que los admins de equipo no la puedan cambiar.",
    oaTeamPoliciesHint: "Las reglas se aplicarán a reuniones nuevas cuando se active el enforcement. Los admins ya pueden configurar la matriz.",
    oaKindExternal: "Reuniones externas", oaKindInternal: "Reuniones internas", oaKindUnscheduled: "No agendadas",
    oaCapture: "Captura", oaVisibility: "Visibilidad", oaInherit: "Heredar",
    oaCapOn: "Activa", oaCapOptional: "Opcional", oaCapOff: "Apagada",
    oaVisAll: "Todos los equipos", oaVisTeam: "Solo este equipo", oaVisOff: "Oculta",
    oaLock: "Bloquear este ajuste", oaUnlock: "Desbloquear",
    captureHead: "Cómo se graban las reuniones",
    captureDesc: "Elegí quién graba tus reuniones: la extensión de OctoMeet en tu Chrome, el notetaker o los dos.",
    captureHybrid: "Híbrido",
    captureHybridDesc: "En Google Meet, hacé clic en el ícono de OctoMeet para grabar desde tu navegador. Si no lo hacés en {n} min, entra el notetaker. Las reuniones a las que no entrás, y las de Zoom o Teams, las graba el notetaker. Sin la extensión, graba el notetaker como siempre.",
    captureExtension: "Solo navegador",
    captureExtensionDesc: "El notetaker no entra nunca. Solo se guardan las llamadas de Google Meet que grabes con la extensión: Zoom, Teams y las reuniones a las que no entrás no se graban.",
    captureBot: "Notetaker (recomendado)",
    captureBotDesc: "El notetaker entra solo a tus reuniones. Nadie tiene que hacer nada.",
    captureByCompany: "Tu empresa define cómo se graban las reuniones: {mode}.",
    captureWait: "Minutos de espera para el clic antes de que entre el notetaker",
    captureSaved: "Modo de grabación guardado",
    botGuestCard: "Para que el notetaker entre sin esperar en la sala, permití que OctoMeet lo agregue como invitado a las reuniones que organizás.",
    botGuestAllow: "Permitir",
    botGuestLater: "Ahora no",
    botGuestSwitch: "Agregar al notetaker como invitado en mis reuniones",
    botGuestDesc: "En las reuniones de Google Meet que organizás, OctoMeet agrega a {email} como invitado para que entre sin pedir permiso. Los demás invitados no reciben ningún mail.",
    botGuestNeedsGrant: "OctoMeet necesita tu permiso para editar los eventos de tu calendario.",
    recordedByBrowser: "Grabado desde tu navegador",
    recordedByBrowserOther: "Grabado desde el navegador",
    recordedByNotetaker: "Grabado por el notetaker",
    zoomNotConnected: "Conectá tu Zoom en Configuración para grabar reuniones de Zoom.",
    zoomReconnectNeeded: "Volvé a conectar tu Zoom en Configuración para grabar reuniones de Zoom.",
    zoomSdkUnavailable: "La grabación de reuniones de Zoom no está disponible en este momento.",
    zoomSkippedBanner: "{n} reuniones de Zoom no se van a grabar hasta que conectes tu Zoom.",
    connectZoom: "Conectar Zoom",
    oaReadOnly: "Solo lectura - reunión de {name}", oaMeetingUnavailable: "Esta reunión no está disponible.", oaBack: "Volver",
    oaAdminsSee: "Los administradores de {org} pueden ver tus reuniones. Cuando la empresa usa sus propias carpetas, los equipos de cada carpeta también ven las reuniones archivadas ahí.",
    oaErrOutside: "Ese email no es del dominio de la empresa", oaErrOtherCompany: "Esa persona pertenece a otra empresa",
    oaErrLastAdmin: "La empresa necesita al menos un administrador", oaErrSelf: "No podés quitarte a vos mismo", oaErrEmail: "Ingresá un email válido",
    oaErrDrive: "Pegá el ID o el link de la unidad compartida", oaErrBusy: "Otra persona está editando. Probá de nuevo.", oaErrGeneric: "No se pudo guardar. Probá de nuevo.",
    oaErrTooMany: "Supera el límite (50 equipos, 100 carpetas, 500 personas por equipo). Quitá algunos primero.",
    orgDriveManaged: "Esta unidad compartida la conectó OctoMeet. Escribinos para cambiarla.", orgDriveNotSet: "Todavía no está conectada: primero OctoMeet conecta la unidad compartida de la empresa.",
    oaErrForbidden: "Solo los administradores de la empresa pueden abrir esta página",
    shareWho: "Quién recibe el reporte después de cada reunión", shareMe: "Solo conmigo", shareDefaultBadge: "Predeterminado",
    shareMeDesc: "Solo lo recibís vos. Igual podés compartir cualquier reporte a mano.",
    shareOrg: "Participantes de mi organización", shareOrgDesc: "Los participantes de {domain} también reciben el resumen y acceso al reporte.",
    shareExt: "Participantes fuera de mi organización",
    shareExtDesc: "También clientes, candidatos y cualquier persona fuera de {domain}. Reciben el reporte completo por email.",
    shareExtOff: "Tu empresa desactivó compartir fuera de la organización.",
    extConfirmTitle: "¿Compartir fuera de tu organización?",
    extConfirmLevel: "Desde ahora, las personas fuera de {domain} que participen en tus reuniones van a recibir el reporte completo por email, con el resumen y la transcripción.",
    extConfirmPeople: "Estas personas están fuera de tu organización: {emails}. Van a ver el reporte completo.",
    extConfirmLink: "Cualquier persona con el link, dentro o fuera de tu organización, va a ver el reporte completo.",
    extConfirmCta: "Sí, compartir afuera", extBlocked: "Tu empresa no permite compartir fuera de la organización: {emails}",
    externalTag: "Externo", companyFoldersNote: "Estas carpetas las define tu empresa.", orgFolderEmpty: "Todavía no hay reuniones en esta carpeta.",
    linkAccessTitle: "Acceso al link", linkRestricted: "Restringido", linkRestrictedDesc: "Solo las personas con acceso pueden abrir el link",
    linkOrg: "Cualquiera de {company} con el link", linkOrgDesc: "Inician sesión con su cuenta de Google de {company}", linkYourCompany: "tu empresa",
    linkPublic: "Cualquiera con el link", linkPublicDesc: "Sin iniciar sesión, dentro o fuera de tu organización",
    linkNowRestricted: "Link restringido: solo lo abren las personas con acceso", linkNowOrg: "Cualquiera de {company} puede abrir el link", linkSaveFailed: "No se pudo cambiar el acceso al link",
    linkCopiedRestricted: "Link copiado. Solo lo abren las personas con acceso", linkCopiedOrg: "Link copiado. Lo abren las personas de {company} después de iniciar sesión",
    linkCopiedPublic: "Link copiado. Cualquiera que lo tenga puede ver el reporte", linkCopyFailed: "No se pudo copiar el link",
    linkSignInRestricted: "Este reporte es restringido. Iniciá sesión con Google para comprobar que tenés acceso",
    linkSignInOrg: "Solo las personas de {company} pueden abrir este reporte. Iniciá sesión con tu cuenta de Google de {company}",
    linkNoAccess: "{account} no tiene acceso a este reporte. Pedile al dueño que te lo comparta o cambiá de cuenta.",
    linkNotInOrg: "{account} no es parte de {company}. Cambiá a tu cuenta de {company}.",
  },
};
// Merge order: base table, machine-generated languages (i18n-extra.js), then the
// hand-maintained EXTRA (en/es) wins. Missing keys fall back to EN via t()/tr().
for (const lng of Object.keys(TR)) TR[lng] = { ...TR[lng], ...(EXTRA_LANGS[lng] || {}), ...(EXTRA[lng] || {}) };

// Module-level translator + current language, so components that don't receive the `t` prop
// (e.g. MeetingVideo) can still translate. CUR_LANG is synced from the App on every render.
let CUR_LANG = "en";
const tr = (k) => (TR[CUR_LANG] && TR[CUR_LANG][k]) || TR.en[k] || k;
// Interpolated strings: tf("recordingOf", { name }) with dictionary text "Recording {name}".
const tf = (k, vars = {}) => Object.entries(vars).reduce((s, [n, v]) => s.split(`{${n}}`).join(String(v)), tr(k));
// Locale for date/time formatting - follows the UI language instead of hardcoding en-US.
const LOC = () => (CUR_LANG === "en" ? "en-US" : CUR_LANG);
const isRTL = (code) => !!(LANGS.find((l) => l.code === code) || {}).rtl;

/* ---------------------------- storage shim ------------------------- */
const mem = {};
const store = {
  async get(key, fallback) {
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        const v = window.localStorage.getItem(key);
        return v != null ? JSON.parse(v) : fallback;
      }
    } catch (e) { /* unavailable */ }
    return key in mem ? mem[key] : fallback;
  },
  async set(key, val) {
    mem[key] = val;
    try {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.setItem(key, JSON.stringify(val));
      }
    } catch (e) { /* ignore */ }
  },
};

const POLICY_KEY = "octomeet:meeting-policy:v1";
// Synchronous read of the configured notetaker display name (used when launching bots).
function notetakerName() {
  try { const v = JSON.parse(window.localStorage.getItem(POLICY_KEY) || "null"); return (v && v.notetakerName) || "OctoMeet AI"; } catch { return "OctoMeet AI"; }
}

/* ---------------------------- Claude API --------------------------- */
async function callClaude(messages, system) {
  const res = await fetch("/api/anthropic", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 3000, system, messages }),
  });
  if (!res.ok) throw new Error("API request failed (" + res.status + ")");
  const data = await res.json();
  // Strip em/en dashes from every client-side Claude output (chat answers, uploaded-report JSON) -
  // they read as an AI tell. Safe for the JSON path too (JSON syntax never uses these characters).
  return (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("\n").replace(/[—–]/g, "-");
}
function extractJSON(text) {
  let t = (text || "").trim();
  t = t.replace(/^```json/i, "").replace(/^```/, "").replace(/```$/, "").trim();
  const s = t.indexOf("{"), e = t.lastIndexOf("}");
  if (s !== -1 && e !== -1) t = t.slice(s, e + 1);
  return JSON.parse(t);
}

/* ------------------------- transcript parsing ---------------------- */
// Does the text before a colon look like a speaker label (a name or "Speaker 1")?
// Accepts digits ("Speaker 1"), long/multi-part names, "(External)" tags - but rejects
// sentence colons ("the ratio is 3:1", "Note: ...") so transcript lines parse correctly.
function looksLikeSpeaker(s) {
  if (!s || s.length > 48) return false;
  if (/^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ'.\-]* ?\d{1,3}$/.test(s)) return true;            // "Speaker 1", "Guest2"
  if (/^[A-Za-zÀ-ÿ'.\-]+(?:[ ][A-Za-zÀ-ÿ'.()\-]+){0,6}$/.test(s)) return true;  // real names, incl. long/multi-part
  return false;
}

function parseTranscript(raw) {
  const lines = (raw || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const turns = [];
  for (const line of lines) {
    const tm = line.match(/^\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*(.*)$/);
    let t = "", rest = line;
    if (tm) { t = tm[1]; rest = tm[2]; }
    else {
      // Bare-seconds stamp ("[125] Name: ...") from early in-house-bot transcripts -> normalize to m:ss
      // so these render as proper dialog turns (and subtitles get timings) instead of one giant blob.
      const bs = line.match(/^\[(\d{1,5})\]\s*(.*)$/);
      if (bs) { const s = parseInt(bs[1], 10); t = Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); rest = bs[2]; }
    }
    // Anchor on the FIRST colon and validate the left side as a speaker label. This
    // handles "Speaker 1:" (Recall's fallback for unresolved guests) and long names,
    // which the old fixed-width letters-only regex silently dropped (collapsing the
    // whole transcript into one turn).
    const ci = rest.indexOf(":");
    let speaker = null, body = null;
    if (ci > 0) {
      const left = rest.slice(0, ci).trim();
      const right = rest.slice(ci + 1).trim();
      if (right && looksLikeSpeaker(left)) { speaker = left; body = right; }
    }
    if (speaker) turns.push({ t, at: tsToSeconds(t), speaker, text: body });
    else if (turns.length) turns[turns.length - 1].text += " " + rest;
    else turns.push({ t, at: tsToSeconds(t), speaker: "Speaker", text: rest });
  }
  return turns;
}

/* ------------------------------ seed ------------------------------- */
function mk(o) {
  const rs = o.readScore ?? 85;
  return {
    durationMin: 30, source: "Google Meet", folder: "Sales Call", folderLocked: true,
    owner: "NB", topics: [], keyQuestions: [], actionItems: [], nextSteps: [],
    summary: "", sentimentLabel: "Positive", video: VIDEOS[0],
    sentimentTimeline: [0.2, 0.4, 0.5, 0.4, 0.6, 0.7, 0.7, 0.8],
    scores: { overall: rs, engagement: Math.min(99, rs + 7), sentiment: Math.max(40, rs - 7), balance: 80, clarity: 82 },
    participants: [], transcript: [],
    ...o,
  };
}

function seedMeetings() {
  const list = [
    mk({
      id: "m_vertex", title: "Vertex Retail - Partnership", date: "2026-06-25",
      timeStart: "2:06 PM", timeEnd: "2:25 PM", durationMin: 19, source: "Google Meet",
      folder: "Partnership Alignment", owner: "NB", readScore: 89, participantsCount: 3,
      scores: { overall: 89, engagement: 96, sentiment: 82, balance: 78, clarity: 86 },
      sentimentLabel: "Positive", sentimentTimeline: [0.3, 0.4, 0.5, 0.55, 0.6, 0.7, 0.75, 0.8],
      summary:
        "Intro and alignment call exploring a partner-led go-to-market for a new region. The call covered the platform's core capabilities, current traction and reference customers, the ideal customer profile, and the commercial model. Both sides agreed on a partner-led approach: local partners introduce prospects and open doors while the vendor handles demos, proofs of concept and closing, with partners earning a share of the monthly subscription revenue for deals they introduce. A 30-minute product demo was scheduled for Tuesday at 9:00 a.m. Eastern.",
      topics: ["Company & product overview", "Market traction & references", "Ideal customer profile", "Partnership model & economics", "Next steps & demo"],
      keyQuestions: [
        "Which markets is the product strongest in today?",
        "How are responsibilities split between the vendor and the partner?",
        "When can we schedule the demo?",
      ],
      actionItems: [
        { owner: "Alex Carter", task: "Present identified opportunities to the leadership team after the demo", due: "After demo", done: false },
        { owner: "Nicolas Benech", task: "Book a 30-minute product demo for Tuesday at 9:00 a.m. Eastern", due: "Tue", done: false },
        { owner: "Alex Carter", task: "Prepare a short list of target accounts to discuss during the demo", due: "Before demo", done: false },
      ],
      nextSteps: ["Run the 30-minute demo Tuesday 9:00 a.m. ET", "Partner prepares the target-account list"],
      participants: [
        { name: "Nicolas Benech", role: "Octomeet (You)", talkPct: 84, sentiment: "Positive" },
        { name: "Alex Carter", role: "Regional Partner", talkPct: 12, sentiment: "Positive" },
        { name: "Guest", role: "Guest", talkPct: 4, sentiment: "Neutral" },
      ],
      transcript: parseTranscript(
`[00:09] Nicolas Benech: Hi Alex, how are you? Thanks for rescheduling.
[00:21] Alex Carter: All good - I'm based in Florida, so we're in a similar time zone.
[01:22] Nicolas Benech: Great. So at a high level, we take the operations work teams were doing manually and use AI to improve all of it - prioritizing communication, task management, audits, inventory and KPI insights across mobile and desktop.
[02:55] Nicolas Benech: We work with more than a hundred locations across several regions, and now we're opening this market through partners.
[08:20] Alex Carter: And what would my role be - how would responsibilities be divided?
[08:24] Nicolas Benech: Local partners open doors and make introductions; we handle pitching, POCs, integrations and closing, and partners earn a share of the subscription revenue for the deals they introduce.
[17:28] Alex Carter: When can we schedule a demo?
[17:58] Nicolas Benech: Let's do a 30-minute demo Tuesday at 9 a.m. Eastern. I'll book it.
[18:52] Nicolas Benech: Perfect. Thanks a lot for the time and for connecting.`
      ),
    }),
    mk({
      id: "m_acme", title: "Acme Corp - Intro Call", date: "2026-06-26",
      timeStart: "12:00 PM", timeEnd: "12:37 PM", durationMin: 37, source: "Google Meet",
      folder: "Partnership Alignment", owner: "AS", readScore: 88, participantsCount: 3,
      summary: "Intro call with Acme Corp exploring a partnership to bring the platform to new accounts. Covered product capabilities, the ideal customer profile, and the partner revenue-share model. Agreed to align on a target list and a follow-up demo.",
      topics: ["Intro & context", "Product overview", "Ideal customer profile", "Partner economics"],
      keyQuestions: ["Which segments are the best fit?", "How does partner onboarding work?"],
      actionItems: [
        { owner: "Maria Lopez", task: "Share 3-5 target accounts", due: "This week", done: false },
        { owner: "Nicolas Benech", task: "Send partner one-pager and demo link", due: "Jun 27", done: false },
      ],
      nextSteps: ["Align on target accounts", "Schedule product demo"],
      participants: [
        { name: "Nicolas Benech", role: "Octomeet (You)", talkPct: 58, sentiment: "Positive" },
        { name: "Maria Lopez", role: "Partner Prospect", talkPct: 34, sentiment: "Positive" },
        { name: "Guest", role: "Guest", talkPct: 8, sentiment: "Neutral" },
      ],
      transcript: parseTranscript(
`[00:10] Nicolas Benech: Thanks for joining, Maria. Let me give you a quick overview of the platform and how the partnership works.
[00:40] Maria Lopez: Sounds great. I work with several groups here, so I'm curious about the fit.
[01:20] Nicolas Benech: Perfect - we centralize operations with AI: communication, tasks, audits, inventory and KPIs. Partners open doors and we close.`
      ),
    }),
    mk({
      id: "m_northwind", title: "Northwind - Product Demo", date: "2026-06-26",
      timeStart: "10:00 AM", timeEnd: "10:58 AM", durationMin: 58, source: "Google Meet",
      folder: "Partnership Alignment", owner: "NB", readScore: 89, participantsCount: 2,
      summary: "Full product demo for Northwind covering the mobile and desktop experience: AI-prioritized communication, task auditing, image audits, and KPI dashboards. Strong interest; discussed a pilot scope and pricing.",
      topics: ["Live demo", "Image audits", "KPI dashboards", "Pilot scope", "Pricing"],
      keyQuestions: ["What does a pilot rollout look like?", "How is pricing structured?"],
      actionItems: [
        { owner: "Nicolas Benech", task: "Send pilot proposal and pricing", due: "Jun 27", done: false },
        { owner: "Jordan Vela", task: "Confirm pilot group internally", due: "Jul 1", done: false },
      ],
      nextSteps: ["Send pilot proposal", "Confirm pilot group"],
      participants: [
        { name: "Nicolas Benech", role: "Octomeet (You)", talkPct: 63, sentiment: "Positive" },
        { name: "Jordan Vela", role: "Ops Lead", talkPct: 37, sentiment: "Positive" },
      ],
      transcript: parseTranscript(
`[00:12] Nicolas Benech: Let me share my screen and walk you through the platform end to end.
[00:45] Jordan Vela: Please do - I'm most interested in the audit workflows.
[01:10] Nicolas Benech: Great, that's one of our strongest features. Teams submit photos and AI scores compliance automatically.`
      ),
    }),
    mk({
      id: "m_daniela", title: "Candidate Interview - Daniela R.", date: "2026-06-25",
      timeStart: "10:30 AM", timeEnd: "11:10 AM", durationMin: 40, source: "Google Meet",
      folder: "Job Interview", owner: "NB", readScore: 87, participantsCount: 3,
      summary: "Interview conversation covering background, experience and role expectations. Positive rapport; next round to be scheduled.",
      topics: ["Background", "Experience", "Role expectations", "Next steps"],
      keyQuestions: ["What is the candidate's availability?", "Which strengths fit the role best?"],
      actionItems: [{ owner: "Asaf B.", task: "Schedule second-round interview", due: "This week", done: false }],
      nextSteps: ["Schedule next round"],
      participants: [
        { name: "Asaf B.", role: "Interviewer", talkPct: 52, sentiment: "Positive" },
        { name: "Daniela R.", role: "Candidate", talkPct: 48, sentiment: "Positive" },
      ],
      transcript: parseTranscript(
`[00:08] Asaf B.: Thanks for coming in, Daniela. Tell me a bit about your background.
[00:30] Daniela R.: Sure - I've spent the last few years in operations and analytics.`
      ),
    }),
    mk({
      id: "m_daniel", title: "Weekly 1:1 - Daniel M.", date: "2026-06-25",
      timeStart: "10:00 AM", timeEnd: "10:07 AM", durationMin: 7, source: "Google Meet",
      folder: "One-on-One", owner: "NB", readScore: 89, participantsCount: 2,
      summary: "Quick one-on-one sync to align on the week's priorities and outstanding follow-ups.",
      topics: ["Weekly priorities", "Follow-ups"],
      keyQuestions: ["What are the top priorities this week?"],
      actionItems: [{ owner: "Daniel M.", task: "Send updated account list", due: "Today", done: false }],
      nextSteps: ["Sync again Friday"],
      participants: [
        { name: "Nicolas Benech", role: "Octomeet (You)", talkPct: 55, sentiment: "Positive" },
        { name: "Daniel M.", role: "Teammate", talkPct: 45, sentiment: "Positive" },
      ],
      transcript: parseTranscript(`[00:05] Nicolas Benech: Quick sync - what's top of your list this week?`),
    }),
    mk({
      id: "m_globex", title: "Globex - Sales Call", date: "2026-06-24",
      timeStart: "4:30 PM", timeEnd: "5:27 PM", durationMin: 57, source: "Google Meet",
      folder: "Sales Call", owner: "AS", readScore: 85, participantsCount: 4,
      summary: "Sales conversation with the Globex team covering operational challenges and how the AI platform addresses communication, task management and compliance at scale.",
      topics: ["Operations challenges", "Task management", "Compliance", "Scale & rollout"],
      keyQuestions: ["How does the platform scale across many locations?", "What is the rollout timeline?"],
      actionItems: [
        { owner: "Anita S.", task: "Send recap and next-steps email", due: "Jun 25", done: false },
        { owner: "Globex team", task: "Identify pilot region", due: "Jul 1", done: false },
      ],
      nextSteps: ["Recap email", "Identify pilot region"],
      participants: [
        { name: "Anita S.", role: "Octomeet", talkPct: 40, sentiment: "Positive" },
        { name: "Globex Ops", role: "Prospect", talkPct: 35, sentiment: "Neutral" },
        { name: "Globex IT", role: "Prospect", talkPct: 15, sentiment: "Neutral" },
        { name: "Guest", role: "Guest", talkPct: 10, sentiment: "Neutral" },
      ],
      transcript: parseTranscript(`[00:10] Anita S.: Thanks everyone - let's start with your biggest operational headaches today.`),
    }),
    mk({
      id: "m_initech", title: "Initech - Partnership", date: "2026-06-24",
      timeStart: "3:00 PM", timeEnd: "3:23 PM", durationMin: 23, source: "Read",
      folder: "Partnership Alignment", owner: "SL", readScore: 84, participantsCount: 2,
      summary: "Partnership discussion about introducing the platform to a network of accounts and the revenue-share model for introduced deals.",
      topics: ["Partnership model", "Network introductions", "Revenue share"],
      keyQuestions: ["Which accounts can be introduced first?"],
      actionItems: [{ owner: "Gilbert P.", task: "Shortlist initial introductions", due: "This week", done: false }],
      nextSteps: ["Shortlist introductions"],
      participants: [
        { name: "Sol L.", role: "Octomeet", talkPct: 60, sentiment: "Positive" },
        { name: "Gilbert P.", role: "Partner Prospect", talkPct: 40, sentiment: "Positive" },
      ],
      transcript: parseTranscript(`[00:08] Sol L.: Gilbert, great to connect - let me explain how our partner program works.`),
    }),
    mk({
      id: "m_lumio", title: "Lumio - Partnership", date: "2026-06-24",
      timeStart: "2:00 PM", timeEnd: "2:31 PM", durationMin: 31, source: "Read",
      folder: "Partnership Alignment", owner: "SL", readScore: 86, participantsCount: 2,
      summary: "Intro and alignment call about the platform and a potential partnership across the contact's network.",
      topics: ["Intro", "Platform overview", "Partnership fit"],
      keyQuestions: ["What support do partners get during deals?"],
      actionItems: [{ owner: "Nicolas Benech", task: "Send partnership deck", due: "Jun 25", done: false }],
      nextSteps: ["Send deck", "Book follow-up"],
      participants: [
        { name: "Sol L.", role: "Octomeet", talkPct: 57, sentiment: "Positive" },
        { name: "Neliana V.", role: "Partner Prospect", talkPct: 43, sentiment: "Positive" },
      ],
      transcript: parseTranscript(`[00:06] Sol L.: Hi Neliana, thanks for the time - let me walk you through the platform.`),
    }),
    mk({
      id: "m_samara", title: "Final Interview - Samara K.", date: "2026-06-24",
      timeStart: "1:30 PM", timeEnd: "1:39 PM", durationMin: 9, source: "Google Meet",
      folder: "Job Interview", owner: "NB", readScore: 91, participantsCount: 2,
      summary: "Short final interview covering motivation, fit and expectations for the role. Very positive tone.",
      topics: ["Motivation", "Role fit", "Expectations"],
      keyQuestions: ["Why does the candidate want this role?"],
      actionItems: [{ owner: "CEO", task: "Share decision by end of week", due: "Fri", done: false }],
      nextSteps: ["Decision by Friday"],
      participants: [
        { name: "CEO", role: "Interviewer", talkPct: 45, sentiment: "Positive" },
        { name: "Samara K.", role: "Candidate", talkPct: 55, sentiment: "Positive" },
      ],
      transcript: parseTranscript(`[00:05] CEO: Samara, thanks for joining - tell me what drew you to the company.`),
    }),
  ];
  return list.map((m, i) => ({ ...m, video: VIDEOS[i % VIDEOS.length] }));
}

// Adapt a real meeting+report row from Supabase into the UI meeting shape.
const hhmm = (iso) => { try { return iso ? new Date(iso).toLocaleTimeString(LOC(), { hour: "numeric", minute: "2-digit" }) : ""; } catch { return ""; } };
// Local calendar date (YYYY-MM-DD) of an ISO timestamp. List dates + buckets must follow the
// VIEWER's day, not UTC - a 23:25 local meeting was showing as "tomorrow" via the UTC date.
const localDateISO = (iso) => {
  const d = iso ? new Date(iso) : new Date();
  if (Number.isNaN(d.getTime())) return REF_TODAY;
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
// mm:ss (e.g. 01:26) or h:mm:ss (e.g. 1:24:40) for a duration in seconds.
const fmtDur = (sec) => {
  sec = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p2 = (n) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${p2(m)}:${p2(s)}` : `${p2(m)}:${p2(s)}`;
};
// Meeting length in SECONDS. The stored duration_min is minute-rounded, so for real mm:ss precision
// we prefer the last transcript timestamp (second-accurate); fall back to duration_min * 60.
const meetingDurationSec = (m) => {
  const lastAt = (m.transcript || []).reduce((mx, t) => Math.max(mx, (t && t.at) || 0), 0);
  return lastAt > 1 ? Math.round(lastAt) : Math.round((m.durationMin || 0) * 60);
};
// Exact recorded-video length, read from the mp4's metadata (the transcript-derived value above only
// marks the last spoken word, which under-reports the true video length). preload="metadata" fetches
// just the small header (with +faststart it is at the front), NOT the video data, so it stays cheap;
// results are cached per src so the reports list probes each file at most once.
const _vidDurCache = new Map();
function useVideoDuration(src) {
  const [d, setD] = useState(() => (src && _vidDurCache.get(src)) || 0);
  useEffect(() => {
    if (!src) { setD(0); return; }
    if (_vidDurCache.has(src)) { setD(_vidDurCache.get(src)); return; }
    let alive = true;
    const v = document.createElement("video");
    v.preload = "metadata"; v.muted = true;
    const cleanup = () => { v.removeEventListener("loadedmetadata", onMeta); v.removeEventListener("error", cleanup); try { v.removeAttribute("src"); v.load(); } catch (e) {} };
    function onMeta() { const dur = v.duration; if (dur && isFinite(dur) && dur > 0) { _vidDurCache.set(src, dur); if (alive) setD(dur); } cleanup(); }
    v.addEventListener("loadedmetadata", onMeta); v.addEventListener("error", cleanup);
    v.src = src;
    return () => { alive = false; cleanup(); };
  }, [src]);
  return d;
}
// Shows the ACTUAL recorded-video duration once the mp4 metadata loads, falling back to the
// transcript estimate until then. Only renders when there is a real duration to show.
function MeetingDuration({ meeting }) {
  const real = useVideoDuration(meeting && meeting.video);
  const sec = real > 0 ? real : meetingDurationSec(meeting);
  if (!(sec > 0)) return null;
  return <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-1.5 py-0.5 text-[12px] font-semibold text-slate-500" title="Meeting duration"><Clock size={11} className="text-slate-400" />{fmtDur(sec)}</span>;
}
// Zoom meetings nothing can record (no SDK-ready Zoom connection): the server keeps them 'skipped' with the reason.
const ZOOM_SKIP_TEXT = { zoom_not_connected: "zoomNotConnected", zoom_reconnect_required: "zoomReconnectNeeded", zoom_sdk_unavailable: "zoomSdkUnavailable" };
const zoomSkipText = (reason) => (ZOOM_SKIP_TEXT[reason] ? tr(ZOOM_SKIP_TEXT[reason]) : null);
const zoomNeedsConnect = (reason) => reason === "zoom_not_connected" || reason === "zoom_reconnect_required";
// "Modo Read.ai" (api/lib/bot-guest.js): the one-time consent that lets OctoMeet add the notetaker as a guest to the
// meetings the person organizes, so it enters without waiting in the lobby.
const BOTGUEST_GRANT_URL = "/api/auth/google/start?perm=invite";
const BOTGUEST_CARD_KEY = "om_botguest_card_v1";
function BotGuestCard() {
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem(BOTGUEST_CARD_KEY) === "1"; } catch (e) { return false; } });
  const [st, setSt] = useState(null);
  useEffect(() => {
    if (hidden) return;
    fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setSt(d); }).catch(() => {});
  }, [hidden]);
  const g = st && st.bot_guest;
  if (hidden || !g || g.granted || !g.enabled || st.capture_mode === "extension") return null;
  const dismiss = () => { try { localStorage.setItem(BOTGUEST_CARD_KEY, "1"); } catch (e) { /* private mode */ } setHidden(true); };
  return (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-violet-200 bg-violet-50 px-4 py-3">
      <UserPlus size={16} className="shrink-0 text-violet-600" />
      <span className="flex-1 text-sm text-slate-700">{tr("botGuestCard")}</span>
      <a href={BOTGUEST_GRANT_URL} className="inline-flex min-h-11 items-center rounded-lg bg-violet-600 px-3 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("botGuestAllow")}</a>
      <button onClick={dismiss} className="inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-[13px] text-slate-500 hover:text-slate-700">{tr("botGuestLater")}</button>
    </div>
  );
}
function statusSummary(status, captureMode, error) {
  if (captureDisplayStatus(status, captureMode) === "awaiting_authorization") return zoomAuthorizationSummary(CUR_LANG);
  switch (status) {
    case "skipped": return zoomSkipText(error) || "";
    case "scheduled": return tr("statusScheduled");
    case "joining": return tr("statusJoining");
    case "in_call": return tr("statusInCall");
    case "recording": return tr("statusRecording");
    case "processing": return tr("statusProcessing");
    case "error": return "⚠️ The notetaker couldn't complete this meeting. Check the meeting link or permissions and try again.";
    default: return "";
  }
}
// Detect the meeting platform from its URL so the preview badge shows the real medium
// (Google Meet / Zoom / Teams) like Read.ai - not the generic OctoMeet icon.
function platformFromUrl(url) { return platformLabel(url); }
function botStartError(data = {}) {
  const zoomMessage = zoomCaptureErrorMessage(data.error, CUR_LANG);
  if (zoomMessage) return zoomMessage;
  const messages = {
    invalid_meeting_url: ["Use a valid HTTPS meeting link from Meet, Zoom or Teams.", "Usá un enlace HTTPS válido de Meet, Zoom o Teams."],
    unsupported_platform: ["This meeting platform is not supported.", "Esta plataforma de reuniones no está admitida."],
    platform_disabled: ["Recording for this platform is not enabled yet. No bot was scheduled.", "La grabación en esta plataforma todavía no está habilitada. No se programó un bot."],
    invalid_join_at: ["Choose a valid meeting date and time.", "Elegí una fecha y hora válidas para la reunión."],
    bot_backend_unavailable: ["The bot service is unavailable. Try again later.", "El servicio del bot no está disponible. Reintentá más tarde."],
    bot_dispatch_timeout: ["The bot request could not be confirmed. Check the meeting status before retrying.", "No se pudo confirmar la solicitud del bot. Revisá el estado de la reunión antes de reintentar."],
    bot_dispatch_failed: ["The bot service did not accept this meeting. Try again later.", "El servicio del bot no aceptó esta reunión. Reintentá más tarde."],
    meeting_not_armed: ["This meeting is not armed. Check its status before retrying.", "Esta reunión no tiene un bot programado. Revisá su estado antes de reintentar."],
    recording_limit: ["Your plan's recording limit has been reached.", "Se alcanzó el límite de grabación de tu plan."],
  };
  return (messages[data.error] || ["Could not schedule the bot. Try again later.", "No se pudo programar el bot. Reintentá más tarde."])[CUR_LANG === "es" ? 1 : 0];
}
// "mm:ss" / "h:mm:ss" → seconds (for seeking the video to a highlight's moment).
function tsToSeconds(t) {
  if (typeof t !== "string" || !t.trim()) return null;
  const p = t.trim().split(":").map((n) => parseInt(n, 10));
  if (p.some((n) => Number.isNaN(n))) return null;
  if (p.length === 3) return p[0] * 3600 + p[1] * 60 + p[2];
  if (p.length === 2) return p[0] * 60 + p[1];
  if (p.length === 1) return p[0];
  return null;
}
export function adaptReal(m) {
  // PostgREST may embed reports as an array (to-many) or a single object (to-one,
  // because reports.meeting_id is unique). Handle both so the report is never lost.
  const r = (Array.isArray(m.reports) ? m.reports[0] : m.reports) || {};
  const sc = r.scores || {};
  const done = m.status === "done";
  const engagement = sc.engagement || 0, sentiment = sc.sentiment || 0, clarity = sc.clarity || 0;
  // OCTO SCORE = the average of sentiment and engagement, rounded half-up (Math.round rounds x.5 up).
  // When both signals exist this IS the score; otherwise fall back to whichever exists, then the
  // model's score, so a real meeting never shows a stark 0.
  let overall = (engagement && sentiment) ? Math.round((engagement + sentiment) / 2) : (engagement || sentiment || r.read_score || sc.overall || 0);
  const start = m.start_time || m.created_at;
  const richParts = (Array.isArray(r.participants) && r.participants.length)
    ? r.participants
    : (Array.isArray(m.participants) ? m.participants.map((n) => ({ name: typeof n === "string" ? n : (n && n.name), talkPct: 0, role: "", sentiment: "Neutral" })) : []);
  const kq = (r.key_questions || []).map((k) => (typeof k === "string" ? { q: k, a: "", t: "", at: null, ta: "", atAnswer: null } : { q: k.q || "", a: k.a || "", t: k.t || "", at: tsToSeconds(k.t), ta: k.ta || "", atAnswer: tsToSeconds(k.ta) }));
  let balance = sc.balance || 0;
  // Only derive balance from talk-time when participation data is real (shares sum ~100),
  // so we never show a perfect "100" when there's no talk-time data at all.
  if (!balance && richParts.length > 1) {
    const pcts = richParts.map((p) => p.talkPct || 0);
    const sum = pcts.reduce((a, b) => a + b, 0);
    if (sum >= 90 && sum <= 110) {
      const avg = sum / pcts.length;
      const dev = Math.sqrt(pcts.reduce((a, b) => a + (b - avg) ** 2, 0) / pcts.length);
      balance = Math.max(0, Math.round(100 - dev * 1.5));
    }
  }
  // If the model returned no Read Score but other signals exist, derive one from them
  // so a real, transcribed meeting never shows a stark red 0.
  if (!overall) {
    const sig = [engagement, sentiment, balance, clarity].filter((n) => n > 0);
    if (sig.length) overall = Math.round(sig.reduce((a, b) => a + b, 0) / sig.length);
  }
  const hl = (r.highlights || []).map((h) => (typeof h === "string"
    ? { text: h, t: "", at: null }
    : { text: h.text || h.quote || "", t: h.t || "", at: tsToSeconds(h.t) }));
  // Cover frame: a moment likely to show people talking - the first highlight's timestamp,
  // else ~20% into the meeting (capped at 10 min), else 12s. Skips the black join intro.
  const durSec = (m.duration_min || 0) * 60;
  const firstHi = hl.find((h) => h.at != null);
  const coverAt = firstHi ? firstHi.at : (durSec ? Math.min(Math.round(durSec * 0.2), 600) : 12);
  // A meeting can live in MULTIPLE folders (multi-select). Fall back to the single manual
  // folder, then the AI category, then "Meetings".
  const mFolders = (Array.isArray(m.folders) && m.folders.length) ? m.folders : (m.folder ? [m.folder] : (r.category ? [r.category] : ["Meetings"]));
  return {
    id: m.id, title: m.title || "Meeting", source: platformFromUrl(m.meeting_url) || m.source || "Google Meet",
    date: localDateISO(start), // viewer-local day (UTC slicing put late-evening meetings on the wrong day)
    at: start ? new Date(start).getTime() : 0, // real epoch for exact sorting
    syncedAt: m.status_synced_at ? Date.parse(m.status_synced_at) : (start ? new Date(start).getTime() : 0), // last status heartbeat -> staleness
    timeStart: hhmm(start), timeEnd: hhmm(m.end_time), durationMin: m.duration_min || 0,
    folder: mFolders[0], folders: mFolders, folderLocked: false, owner: "NB", participantsCount: richParts.length,
    orgFolderId: m.org_folder_id || null, // company folder (manual folder mode); never the AI category or personal folders
    scores: { overall, engagement, sentiment, balance, clarity, charisma: sc.charisma || 0 },
    sentimentLabel: r.sentiment_label || "Neutral",
    sentimentTimeline: (Array.isArray(r.sentiment_timeline) && r.sentiment_timeline.length) ? r.sentiment_timeline : [],
    summary: r.summary || (done ? "" : statusSummary(m.status, m.capture_mode, m.error)),
    summaryShort: (typeof r.summary_short === "string" && r.summary_short.trim()) ? r.summary_short.trim() : null,
    topics: r.topics || [],
    keyQuestions: kq.map((k) => k.q),
    keyQA: kq,
    actionItems: [
      ...(r.action_items || []).map((a) => ({ owner: a.owner || "", task: a.task || "", due: a.due || "", t: a.t || "", at: tsToSeconds(a.t), done: !!a.done })),
      // v14 and earlier reports split items between action_items and next_steps. Fold legacy next_steps into the
      // unified Action Items list so nothing is lost before ANALYSIS_VERSION 15 re-analyzes them.
      ...((r.next_steps || []).map((s) => (typeof s === "string"
        ? { task: s, owner: "", due: "", t: "", at: null, done: false }
        : { owner: "", task: (s && (s.task || s.text || s.step)) || "", due: "", t: (s && s.t) || "", at: tsToSeconds(s && s.t), done: false })).filter((s) => s.task && s.task.trim())),
    ],
    chapters: (r.chapters || []).map((c) => (typeof c === "string"
      ? { title: c, summary: "", t: "", at: null, points: [] }
      : { title: c.title || "", summary: c.summary || "", t: c.t || "", at: tsToSeconds(c.t), points: Array.isArray(c.points) ? c.points : [] })),
    highlights: hl,
    coverAt,
    coaching: r.coaching || null,
    pitchAnalysis: (r.coaching && r.coaching.pitch) || null,
    // Legacy only (ANALYSIS_VERSION <= 14): kept so markdown export, agenda rollups and doc generator do not
    // null-check. The dedicated UI card is gone; these items are also folded into actionItems above for display.
    nextSteps: (r.next_steps || []).map((s) => (typeof s === "string"
      ? { task: s, t: "", at: null }
      : { task: s && (s.task || s.text || s.step) || "", t: (s && s.t) || "", at: tsToSeconds(s && s.t) })).filter((s) => s.task && s.task.trim()),
    // Key takeaways (3-5 bullets). Reports from before this field have none: the section stays hidden.
    keyTakeaways: Array.isArray(r.key_takeaways) ? r.key_takeaways.filter((x) => typeof x === "string" && x.trim()) : [],
    participants: richParts.map((p) => ({ name: p.name || "Speaker", role: p.role || "", talkPct: p.talkPct || 0, wpm: p.wpm || 0, sentiment: p.sentiment || "Neutral", isHost: !!p.isHost, initials: (p.name || "?").split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() })),
    transcript: r.transcript ? parseTranscript(r.transcript) : [],
    subtitles: (r.subtitles && typeof r.subtitles === "object") ? r.subtitles : {},
    dubs: (m.dubs && typeof m.dubs === "object") ? m.dubs : {},
    video: recordingPlaybackUrl(m),
    videoExpired: !!(m.stage_info && m.stage_info.videoExpired),
    audioOnly: !!(m.stage_info && m.stage_info.videoTrimmed), // full video expired, the audio copy plays (cost-v2 v3)
    videoExpiresAt: m.video_expires_at || null, // when the full video goes (VIDEO_FULL_HOURS); download before that
    driveLink: typeof m.drive_link === "string" && m.drive_link.startsWith("https://drive.google.com/") ? m.drive_link : null, // company Drive copy (owner only)
    captureMode: m.capture_mode || null,
    // Which path recorded it (cost tracking + a small label): the browser extension or the notetaker.
    recordedVia: m.capture_mode === "inhouse_bot" && (m.recording_url || m.status === "done") ? (m.stage_info && m.stage_info.captureVia === "extension" ? "browser" : "notetaker") : null,
    savedRecording: savedRecordingUrl(m.recording_url),
    // Owner's Link Access choice. Same reading as the server (api/lib/link-access.js linkLevel): no level = restricted.
    linkAccess: ["restricted", "org", "public"].includes(m.link_access) ? m.link_access : "restricted",
    cover_url: m.cover_url || null,
    // Known emails for this meeting (calendar attendees + people it was shared with) - for
    // search, the participants popover and "copy emails".
    attendees: Array.isArray(m.attendees) ? m.attendees : [],
    contacts: (() => {
      const out = [];
      (Array.isArray(m.attendees) ? m.attendees : []).forEach((a) => { const e = typeof a === "string" ? a : (a && a.email); if (e) out.push({ email: String(e).toLowerCase(), name: (a && a.name) || "" }); });
      (Array.isArray(m.shares) ? m.shares : []).forEach((s) => { if (s && s.email && !s.revoked) out.push({ email: String(s.email).toLowerCase(), name: s.name || "" }); });
      const seen = {}; return out.filter((c) => (seen[c.email] ? false : (seen[c.email] = true)));
    })(),
    real: true, status: m.status, error: m.error || null, calendarEventId: m.calendar_event_id || null,
  };
}

/* ----------------------------- helpers ----------------------------- */
const daysAgo = (iso) => {
  const a = new Date(iso + "T00:00:00"), b = new Date(REF_TODAY + "T00:00:00");
  return Math.round((b - a) / 86400000);
};
const bucketOf = (iso) => {
  const d = daysAgo(iso);
  if (d <= 0) return "TODAY";
  if (d <= 7) return "THIS WEEK";
  if (d <= 31) return "THIS MONTH";
  return "EARLIER";
};
// Real timestamp for sorting the reports list: real meetings carry an epoch `at`; demo/seed rows
// fall back to parsing their "YYYY-MM-DD" + "h:mm AM/PM" strings. (The old sort compared the
// concatenated STRINGS lexicographically - "11:25 PM" vs "1:36 AM" - producing a shuffled list.)
const whenMs = (m) => {
  if (m.at) return m.at;
  let base = Date.parse((m.date || REF_TODAY) + "T00:00:00");
  if (!Number.isFinite(base)) base = 0;
  const tm = String(m.timeStart || "").match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (tm) { let h = (+tm[1]) % 12; if (/pm/i.test(tm[3] || "")) h += 12; base += (h * 60 + (+tm[2])) * 60000; }
  return base;
};
const fmtDateFull = (iso) => {
  try { return new Date(iso + "T00:00:00").toLocaleDateString(LOC(), { weekday: "short", month: "short", day: "numeric", year: "numeric" }); }
  catch { return iso; }
};
const fmtDateShort = (iso) => {
  try { return new Date(iso + "T00:00:00").toLocaleDateString(LOC(), { month: "short", day: "numeric", year: "numeric" }); }
  catch { return iso; }
};
const initialsOf = (name) => {
  const s = String(name || "?").trim();
  if (!s) return "?";
  if (s.includes("@")) {
    // Email: try first.last style, else the first two letters of the local part (so it's never lonely).
    const local = s.split("@")[0];
    const parts = local.split(/[.\-_+]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return local.slice(0, 2).toUpperCase();
  }
  const words = s.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[words.length - 1][0]).toUpperCase();
  return words[0].slice(0, 2).toUpperCase();
};
// Score color tiers: 0-20 red, 20-40 orange, 40-70 yellow, 70-80 green-apple (lime), 80-100 green.
const scoreColor = (n) => (n >= 80 ? "#16A34A" : n >= 70 ? "#84CC16" : n >= 40 ? "#EAB308" : n >= 20 ? "#F97316" : "#EF4444");
const OWNER_COLORS = { NB: "#F472B6", AS: "#FB923C", SL: "#34D399" };
const ownerColor = (o) => OWNER_COLORS[o] || "#94A3B8";
// Deterministic, well-spread avatar color from any string (email preferred, else name) so every
// person gets their own stable color.
const AVATAR_PALETTE = ["#7C3AED", "#EC4899", "#F97316", "#10B981", "#3B82F6", "#8B5CF6", "#EF4444", "#06B6D4", "#F59E0B", "#22C55E", "#D946EF", "#0EA5E9"];
const avatarColor = (key) => { const s = String(key || "?"); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return AVATAR_PALETTE[h % AVATAR_PALETTE.length]; };
// Avatar: profile photo when we have one (e.g. the connected Google user), else colored initials.
function Avatar({ name, email, picture, size = 28, className = "" }) {
  const px = size + "px";
  if (picture) return <img src={picture} alt={name || ""} referrerPolicy="no-referrer" className={"shrink-0 rounded-full object-cover " + className} style={{ width: px, height: px }} />;
  return (
    <span className={"flex shrink-0 items-center justify-center rounded-full font-bold text-white " + className}
      style={{ width: px, height: px, background: avatarColor(email || name), fontSize: Math.round(size * 0.38) + "px" }}>
      {initialsOf(name || email)}
    </span>
  );
}

/* ------------------------------ toast ------------------------------ */
function toast(msg) { try { window.dispatchEvent(new CustomEvent("octo-toast", { detail: msg })); } catch (e) { /* ignore */ } }
function Toaster() {
  const [items, setItems] = useState([]);
  useEffect(() => {
    const h = (e) => {
      const id = Math.random().toString(36).slice(2);
      setItems((x) => [...x, { id, msg: e.detail }]);
      setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 2400);
    };
    window.addEventListener("octo-toast", h);
    return () => window.removeEventListener("octo-toast", h);
  }, []);
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[100] flex flex-col gap-2">
      {items.map((i) => (
        <div key={i.id} className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-xl">
          <CheckCircle2 size={15} className="text-emerald-400" /> {i.msg}
        </div>
      ))}
    </div>
  );
}

/* --------------------------- small UI bits ------------------------- */
function PlatformBadge({ source, size = 22 }) {
  const brand = source === "Google Meet" ? "googleMeet" : source === "Zoom" ? "zoom" : source === "Microsoft Teams" ? "teams" : "extension";
  return (
    <span className="absolute -bottom-1.5 -right-1.5 flex items-center justify-center rounded-lg border border-slate-100 bg-white shadow-md" style={{ width: size, height: size }}>
      <BrandIcon name={brand} size={Math.round(size * 0.66)} />
    </span>
  );
}

function VideoThumb({ src, source, size = 40, rounded = "rounded-lg", showBadge = true, at = null, onClick = null, hoverPlay = true, poster = null }) {
  const ref = useRef(null);
  const boxRef = useRef(null);
  // Show the frame at `at` seconds (a highlight's moment) - or ~8s in to skip the black join intro.
  // PERF: the heavy part is mounting a full-recording <video> per thumbnail; with many highlights
  // that is N parallel metadata-loads + seeks against the same mp4 (very slow to paint). So we (a)
  // paint the server cover frame instantly as a CSS poster, and (b) only attach the real <video>
  // once the thumb scrolls into view (IntersectionObserver) or is hovered - off-screen thumbs never
  // fetch. The seeked frame then replaces the poster.
  const seekT = at != null && at >= 0 ? at : 8;
  const posterSrc = src ? (src.includes("#") ? src : src + "#t=" + seekT) : null;
  const [live, setLive] = useState(false);
  useEffect(() => {
    if (!posterSrc || live) return;
    // When a poster (server cover frame) exists on a HOVER-PLAY thumb (the reports list cards), the
    // poster IS the resting image - don't load the mp4 at all until hover. That makes the list paint
    // instantly instead of each card fetching the recording to seek a frame. Highlights (hoverPlay
    // false) still lazily attach in-view so they refine to the per-moment frame.
    if (poster && hoverPlay) return;
    const el = boxRef.current; if (!el) return;
    if (typeof IntersectionObserver === "undefined") { setLive(true); return; }
    const io = new IntersectionObserver((ents) => { if (ents.some((e) => e.isIntersecting)) { setLive(true); io.disconnect(); } }, { rootMargin: "250px" });
    io.observe(el); return () => io.disconnect();
  }, [posterSrc, live, poster, hoverPlay]);
  const seek = () => { const v = ref.current; if (v) { try { v.currentTime = seekT; } catch (e) {} } };
  const onEnter = () => { setLive(true); if (!hoverPlay) return; const v = ref.current; if (v) { try { v.currentTime = 0; const p = v.play(); if (p && p.catch) p.catch(() => {}); } catch (e) {} } };
  const onLeave = () => { if (!hoverPlay) return; const v = ref.current; if (v) { try { v.pause(); seek(); } catch (e) {} } };
  // Outer wrapper does NOT clip, so the platform badge can overlap the corner fully (like
  // Read.ai); only the inner video box is rounded/clipped.
  return (
    <div className={"relative shrink-0" + (onClick ? " cursor-pointer" : "")} style={{ width: size, height: size }} onMouseEnter={onEnter} onMouseLeave={onLeave} onClick={onClick || undefined}>
      <div ref={boxRef} className={"relative h-full w-full overflow-hidden bg-slate-900 " + rounded} style={poster ? { backgroundImage: `url("${poster}")`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}>
        {posterSrc && live
          ? <video ref={ref} src={posterSrc} poster={poster || undefined} muted loop playsInline preload="metadata" onLoadedMetadata={seek} className="h-full w-full object-cover" />
          : posterSrc ? null
          : <div className="h-full w-full bg-gradient-to-br from-violet-400 to-violet-500" />}
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
          <span className="flex items-center justify-center rounded-full bg-black/45" style={{ width: size * 0.4, height: size * 0.4 }}>
            <Play size={size * 0.22} className="ml-px text-white" fill="white" />
          </span>
        </span>
      </div>
      {showBadge && <PlatformBadge source={source} size={Math.max(16, Math.round(size * 0.42))} />}
    </div>
  );
}

function ScoreChip({ value }) {
  const has = Number.isFinite(value) && value > 0;
  const col = !has ? "#94A3B8" : scoreColor(value);
  return (
    <span className="group relative inline-flex items-center gap-1.5 rounded-full bg-slate-50 px-1.5 py-0.5">
      <OctoLogo size={15} />
      <span className="text-[12px] font-bold" style={{ color: col }}>{has ? value : "-"}</span>
      <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-2 w-60 -translate-x-1/2 rounded-xl bg-slate-900 px-3 py-2 text-center text-[11px] font-medium leading-snug text-white opacity-0 shadow-2xl transition-opacity duration-150 group-hover:opacity-100">
        <span className="font-bold">{tr("octoMeetScore")}</span> - {tr("octoMeetScoreTip")}
        <span className="absolute left-1/2 top-full -ml-1 h-2 w-2 -translate-y-1/2 rotate-45 bg-slate-900" />
      </span>
    </span>
  );
}

const STATUS_META = {
  scheduled: { label: tr("badgeScheduled"), cls: "bg-slate-100 text-slate-600", dot: "bg-slate-400" },
  joining: { label: tr("badgeJoining"), cls: "bg-amber-100 text-amber-700", spin: true },
  in_call: { label: tr("badgeInCall"), cls: "bg-amber-100 text-amber-700", dot: "bg-amber-500", pulse: true },
  recording: { label: tr("badgeRecording"), cls: "bg-rose-100 text-rose-700", dot: "bg-rose-500", pulse: true },
  processing: { label: tr("badgeProcessing"), cls: "bg-violet-100 text-violet-700", spin: true },
  error: { label: tr("badgeFailed"), cls: "bg-rose-100 text-rose-700", dot: "bg-rose-500" },
};
function StatusBadge({ status, captureMode }) {
  const displayStatus = captureDisplayStatus(status, captureMode);
  const m = displayStatus === "awaiting_authorization"
    ? { label: zoomAuthorizationLabel(CUR_LANG), cls: "bg-amber-100 text-amber-700", dot: "bg-amber-500" }
    : STATUS_META[displayStatus];
  if (!m) return null;
  return (
    <span className={"inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold " + m.cls}>
      {m.spin ? <Loader2 size={11} className="animate-spin" /> : <span className={"h-1.5 w-1.5 rounded-full " + (m.dot || "bg-slate-400") + (m.pulse ? " animate-pulse" : "")} />}
      {m.label}
    </span>
  );
}

function TalkRibbon({ participants }) {
  return (
    <div className="flex h-2.5 w-full overflow-hidden rounded-full">
      {participants.map((p, i) => (
        <div key={i} title={`${p.name} · ${p.talkPct}%`} style={{ width: p.talkPct + "%", background: SPEAKER_COLORS[i % SPEAKER_COLORS.length] }} />
      ))}
    </div>
  );
}

// Short "how is this measured?" explainer per KPI, shown on hover.
const KPI_INFO = {
  get readScore() { return tr("kpiReadScore"); },
  get engagement() { return tr("kpiEngagement"); },
  get sentiment() { return tr("kpiSentiment"); },
  get balance() { return tr("kpiBalance"); },
  get clarity() { return tr("kpiClarity"); },
  get charisma() { return tr("kpiCharisma"); },
  get fillerWords() { return tr("kpiFillerWords"); },
  get talkingPace() { return tr("kpiTalkingPace"); },
  get questionsAsked() { return tr("kpiQuestionsAsked"); },
  get talkBalance() { return tr("kpiTalkBalance"); },
};
// Grey, semi-transparent hover tooltip (lighter/translucent version of the app's dark tooltips).
// Render inside a container that has `group/tip relative`.
const kpiTip = (text) => text ? (
  <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 w-56 max-w-[80vw] -translate-x-1/2 rounded-lg bg-slate-500/80 px-2.5 py-1.5 text-left text-[11px] font-medium leading-snug text-white opacity-0 shadow-lg backdrop-blur-sm transition-opacity duration-150 group-hover/tip:opacity-100">{text}</span>
) : null;

function ScorePill({ label, value, info }) {
  const has = Number.isFinite(value) && value > 0;
  const col = has ? scoreColor(value) : "#CBD5E1";
  return (
    <div className="group/tip relative rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <div className="text-[10px] uppercase tracking-wider text-slate-400">{label}</div>
      <div className="mt-1 flex items-end gap-1.5">
        <span className="text-xl font-bold" style={{ color: col }}>{has ? value : "-"}</span>
        <span className="mb-0.5 text-[10px] text-slate-300">/100</span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full" style={{ width: (has ? value : 0) + "%", background: col }} />
      </div>
      {kpiTip(info)}
    </div>
  );
}

/* ============================ MAIN APP ============================== */
const NAV = [
  { k: "add-people", tkey: "addPeople", icon: Users },
  { k: "ask", tkey: "ask", icon: Sparkles },
  { k: "reports", tkey: "reports", icon: ClipboardList },
  { k: "folders", tkey: "folders", icon: Folder, plus: true },
  { k: "calendar", tkey: "calendar", icon: Calendar },
  { k: "for-you", tkey: "forYou", icon: Star, gap: true },
  { k: "coaching", tkey: "coaching", icon: Presentation },
  { k: "recommendations", tkey: "recommendations", icon: Lightbulb },
  { k: "meeting-policy", tkey: "meetingPolicy", icon: ShieldCheck },
  { k: "integrations", tkey: "integrations", icon: LayoutGrid, gap: true },
];
const BUCKET_TKEY = { TODAY: "today", "THIS WEEK": "thisWeek", "THIS MONTH": "thisMonth", EARLIER: "earlier" };

// Restricted-report access gate (Read.ai style): primary path is "Continue with Google" via the
// SERVER-SIDE OAuth redirect (identity-only scopes). GIS/One-Tap was dropped: it requires the
// domain in GCP "Authorized JavaScript origins" and broke with origin_mismatch on the branded
// domain; the redirect flow reuses the already-registered redirect_uri, so it works for any
// external Google user with zero console changes. Email-code stays as the fallback.
// link: the meeting link at the restricted / company level ({ level, company, account }): Google sign-in only, no
// email code (that is for per-person invitations); account = who signed in and was refused.
function ShareSignInGate({ token, emailHint, wrongAccount, link, onVerified }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [hint, setHint] = useState(emailHint || "");
  const [mode, setMode] = useState("google"); // "google" | "code"
  const orgLink = link?.level === "org" && link.company;
  const deniedText = link
    ? (link.account ? tf(orgLink ? "linkNotInOrg" : "linkNoAccess", { account: link.account, company: link.company }) : "")
    : (wrongAccount ? tf("shareWrongAccount", { account: wrongAccount, invited: emailHint || tr("shareInvitedEmail") }) : "");
  const googleSignIn = () => {
    setBusy(true);
    window.location.href = "/api/auth/google/start?share=" + encodeURIComponent(token);
  };

  const request = async () => { setBusy(true); setMsg(""); try { const r = await fetch("/api/share-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, action: "request" }) }); const d = await r.json(); if (r.ok) { if (d.emailHint) setHint(d.emailHint); setMsg({ key: "shareCodeSent", values: { email: d.emailHint || hint } }); } else setMsg({ key: "shareCodeSendFailed" }); } catch (e) { setMsg({ key: "shareCodeSendFailed" }); } setBusy(false); };
  const verify = async () => { if (!/^\d{6}$/.test(code)) { setMsg({ key: "shareCodeRequired" }); return; } setBusy(true); setMsg(""); try { const r = await fetch("/api/share-otp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, action: "verify", code }) }); if (r.ok) { onVerified(); return; } const d = await r.json().catch(() => ({})); setMsg({ key: d.error === "expired" ? "shareCodeExpired" : "shareCodeIncorrect" }); } catch (e) { setMsg({ key: "shareVerificationFailed" }); } setBusy(false); };

  return (
    <div className="rai-body flex h-screen items-center justify-center bg-[#F4F5FA] p-4">
      <StyleInject />
      <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-xl">
        <OctoLogo size={40} />
        <h2 className="mt-3 text-lg font-bold text-slate-900">{tr("signInToViewReport")}</h2>
        <p className="mt-1 text-[13px] text-slate-500">{link ? (orgLink ? tf("linkSignInOrg", { company: link.company }) : tr("linkSignInRestricted")) : <>{tr("reportRestrictedContinue")}{hint ? <> (<b className="text-slate-700">{hint}</b>)</> : ""}</>}.</p>
        {deniedText && <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-left text-[12px] text-amber-700">{deniedText}</div>}
        {mode === "google" ? (
          <>
            <button onClick={googleSignIn} disabled={busy} className="mt-4 inline-flex w-full items-center justify-center gap-2.5 rounded-full border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60">
              <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
              {busy ? tr("redirecting") : tr("continueWithGoogle")}
            </button>
            {!link && <>
            <div className="my-4 flex items-center gap-3 text-[11px] text-slate-300"><span className="h-px flex-1 bg-slate-200" />{tr("or")}<span className="h-px flex-1 bg-slate-200" /></div>
            <button onClick={() => { setMode("code"); setMsg(""); request(); }} disabled={busy} className="text-[13px] font-medium text-violet-600 hover:text-violet-700">{tr("emailMeCodeInstead")}</button>
            </>}
          </>
        ) : (
          <>
            <p className="mt-3 text-[13px] text-slate-500">{tr("enter6DigitCode")} <b className="text-slate-700">{hint || tr("shareYourEmail")}</b>.</p>
            <input value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} onKeyDown={(e) => e.key === "Enter" && verify()} inputMode="numeric" aria-label={tr("shareCodeRequired")} placeholder="••••••" autoFocus className="mt-4 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-center text-xl font-bold tracking-[0.4em] outline-none focus:border-violet-400" />
            <button onClick={verify} disabled={busy} className="mt-3 w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{tr("viewReport")}</button>
            <div className="mt-2 flex justify-center gap-4 text-[13px]"><button onClick={request} disabled={busy} className="font-medium text-violet-600 hover:text-violet-700">{tr("resendCode")}</button><button onClick={() => { setMode("google"); setMsg(""); }} className="font-medium text-slate-500 hover:text-slate-700">{tr("backToGoogle")}</button></div>
          </>
        )}
        {msg && <p role="status" className="mt-3 text-[12px] text-slate-500">{tf(msg.key, msg.values || {})}</p>}
        <LegalLinks className="mt-5 text-slate-400" />
      </div>
    </div>
  );
}

// Privacy Policy and Terms of Service (public pages /privacy and /terms): login, share gate and footers.
export function LegalLinks({ className = "" }) {
  return (
    <nav aria-label="Legal" className={"flex flex-wrap items-center justify-center gap-x-2 text-[11px] " + className}>
      <a href="/privacy" target="_blank" rel="noopener" className="hover:underline">{tr("privacyPolicy")}</a>
      <span aria-hidden="true">·</span>
      <a href="/terms" target="_blank" rel="noopener" className="hover:underline">{tr("termsOfService")}</a>
    </nav>
  );
}

export function LanguageSelector({ lang, onChange, compact = false, open, onOpenChange }) {
  const [internalOpen, setInternalOpen] = useState(false);
  const selectedIndex = Math.max(0, LANGS.findIndex(language => language.code === lang));
  const selected = LANGS[selectedIndex];
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const optionRefs = useRef([]);
  const menuId = useId();
  const isOpen = open ?? internalOpen;
  const setOpen = useCallback(value => {
    setInternalOpen(value);
    onOpenChange?.(value);
  }, [onOpenChange]);
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (isOpen) optionRefs.current[activeIndex]?.focus();
  }, [isOpen, activeIndex]);
  useEffect(() => {
    if (!isOpen) return;
    const outside = event => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [isOpen, setOpen]);

  const openMenu = () => {
    setActiveIndex(selectedIndex);
    setOpen(true);
  };
  const handleMenuKey = event => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      // Let the browser continue to the next control after restoring the trigger.
      close(true);
    } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      setActiveIndex(index => event.key === "Home" ? 0 : event.key === "End" ? LANGS.length - 1 : (index + (event.key === "ArrowDown" ? 1 : -1) + LANGS.length) % LANGS.length);
    }
  };

  return <div ref={rootRef} className={compact ? "shrink-0" : "relative shrink-0"} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }}>
    <button ref={triggerRef} type="button" id={`${menuId}-trigger`} aria-label={`${tr("pageLanguage")}: ${selected.label}`} aria-haspopup="menu" aria-expanded={isOpen} aria-controls={isOpen ? menuId : undefined}
      title={compact ? tr("pageLanguage") : undefined}
      onClick={() => isOpen ? close() : openMenu()}
      onKeyDown={event => { if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); openMenu(); } }}
      className={"flex min-h-11 min-w-11 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-violet-500 focus-visible:ring-offset-2 " + (compact ? "gap-0.5 px-1 text-[11px] font-semibold text-slate-300 hover:bg-white/10 hover:text-white focus-visible:ring-offset-slate-900" : "gap-2 border border-slate-200 bg-white px-3 text-sm text-slate-700 hover:bg-slate-50")}>
      {!compact && <Languages size={18} className="shrink-0 text-violet-600" aria-hidden="true" />}
      <span lang={compact ? undefined : selected.code} dir={compact ? undefined : selected.rtl ? "rtl" : "ltr"} className="max-w-36 truncate">{compact ? LCODE[selected.code] : selected.label}</span>
      <ChevronDown size={compact ? 11 : 14} className="shrink-0" aria-hidden="true" />
    </button>
    {isOpen && <div id={menuId} role="menu" aria-labelledby={`${menuId}-trigger`} onKeyDown={handleMenuKey}
      className={"absolute z-[60] mt-1 max-h-[70vh] w-52 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-2xl " + (compact ? "left-3 top-[4.5rem]" : "end-0 top-full")}>
      {LANGS.map((language, index) => <button key={language.code} ref={element => { optionRefs.current[index] = element; }} type="button" role="menuitemradio" aria-checked={lang === language.code} tabIndex={activeIndex === index ? 0 : -1}
        onFocus={() => setActiveIndex(index)}
        onClick={() => { if (language.code !== lang) onChange(language.code); close(true); }}
        className={"flex min-h-11 w-full items-center justify-between gap-3 px-4 py-2 text-start text-sm outline-none hover:bg-slate-50 focus-visible:bg-violet-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-violet-500 " + (lang === language.code ? "font-semibold text-violet-700" : "text-slate-700")}>
        <span lang={language.code} dir={language.rtl ? "rtl" : "ltr"}>{language.label}</span>
        {lang === language.code && <Check size={15} className="shrink-0 text-violet-600" aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}

// PUBLIC read-only report view (opened via ?share=token). No login, no sidebar - shows
// ONLY the one shared report. Restricted (per-person) links require an email code first.
export function SharedReportView({ token, lang, setLang }) {
  CUR_LANG = lang;
  const [meeting, setMeeting] = useState(null);
  const [rawMeeting, setRawMeeting] = useState(null);
  const [translationRequest, setTranslationRequest] = useState(null);
  const [translation, setTranslation] = useState(null);
  const [translationBusy, setTranslationBusy] = useState(false);
  const [translationError, setTranslationError] = useState(false);
  const [role, setRole] = useState("Viewer");
  const [canDl, setCanDl] = useState(true); // the owner's company download permission (shared-report can_download)
  const [err, setErr] = useState(false);
  const [otp, setOtp] = useState(null); // { emailHint } when a code is required
  const loadReport = () => {
    setOtp(null);
    setErr(false);
    fetch("/api/shared-report?token=" + encodeURIComponent(token))
      .then(async (r) => {
        if (r.ok) {
          const d = await r.json();
          const m = adaptReal(d.meeting);
          // Only the same-origin media proxy understands ?share= - appending it to an absolute
          // R2 presigned URL corrupts the SigV4 signature and breaks video playback entirely.
          if (m.video && m.video.startsWith("/api/")) m.video += (m.video.includes("?") ? "&" : "?") + "share=" + encodeURIComponent(token);
          setRole(d.role === "Editor" ? "Editor" : "Viewer");
          setCanDl(d.can_download !== false);
          setRawMeeting(d.meeting);
          setMeeting(m);
          return;
        }
        if (r.status === 403) {
          const d = await r.json().catch(() => ({}));
          // needOtp: a per-person invitation. needSignIn: the meeting link at the restricted / company level.
          if (d.needOtp || d.needSignIn) {
            // ZERO-CLICK path: silently try Google sign-in (prompt=none) ONCE - if the invited
            // account is already signed into this browser, the report opens directly. Failed or
            // wrong-account attempts bounce back with ?gate=1 and land on the gate below.
            const sp = new URLSearchParams(window.location.search);
            const bounced = sp.get("gate") === "1" || sp.get("wrong");
            let tried = false;
            try { tried = sessionStorage.getItem("om_share_auto") === token; } catch (e) {}
            // A signed-in account that was refused (d.account) gets the gate to switch accounts, not another silent try.
            if (!bounced && !tried && !d.account) {
              try { sessionStorage.setItem("om_share_auto", token); } catch (e) {}
              window.location.href = "/api/auth/google/start?share=" + encodeURIComponent(token) + "&auto=1";
              return;
            }
            setOtp({ emailHint: d.emailHint || "", wrong: sp.get("wrong") || "", link: d.needSignIn ? { level: d.linkLevel || "restricted", company: d.company || "", account: d.account || "" } : null });
            return;
          }
        }
        setErr(true);
      })
      .catch(() => setErr(true));
  };
  useEffect(() => { loadReport(); /* eslint-disable-next-line */ }, [token]);

  useEffect(() => {
    if (!translationRequest || !meeting) {
      setTranslation(null); setTranslationBusy(false); setTranslationError(false);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const deadline = setTimeout(() => controller.abort(), 250000);
    setTranslation(null); setTranslationBusy(true); setTranslationError(false);
    requestReportTranslation({ meetingId: meeting.id, shareToken: token, lang: translationRequest.lang, signal: controller.signal })
      .then(result => { if (active) setTranslation(result); })
      .catch(() => { if (active) setTranslationError(true); })
      .finally(() => { clearTimeout(deadline); if (active) setTranslationBusy(false); });
    return () => { active = false; clearTimeout(deadline); controller.abort(); };
  }, [translationRequest, meeting?.id, token]);

  const chooseLanguage = (value) => {
    if (!LANGS.some(language => language.code === value)) return;
    setLang(value);
    if (meeting) setTranslationRequest({ lang: value });
  };
  const shownMeeting = useMemo(() => translatedMeeting(meeting, rawMeeting, translation?.translation, adaptReal), [meeting, rawMeeting, translation]);
  const languageSelector = <LanguageSelector lang={lang} onChange={chooseLanguage} />;
  const accessLanguage = <div className="fixed end-4 top-4 z-50">{languageSelector}</div>;

  if (otp) return <div lang={lang} dir={isRTL(lang) ? "rtl" : "ltr"}>{accessLanguage}<ShareSignInGate token={token} emailHint={otp.emailHint} wrongAccount={otp.wrong} link={otp.link} onVerified={() => { setMeeting(null); loadReport(); }} /></div>;
  if (err) return (
    <div lang={lang} dir={isRTL(lang) ? "rtl" : "ltr"} className="rai-body flex h-screen flex-col items-center justify-center gap-3 bg-[#F4F5FA] p-4 pt-20 text-center text-slate-500">
      {accessLanguage}
      <StyleInject /><OctoLogo size={40} />
      <div className="text-lg font-semibold text-slate-700">{tr("sharedLinkUnavailable")}</div>
      <div className="text-sm">{tr("linkInvalidOrRevoked")}</div>
    </div>
  );
  if (!meeting) return (
    <div lang={lang} dir={isRTL(lang) ? "rtl" : "ltr"} className="rai-body flex h-screen items-center justify-center bg-[#F4F5FA] p-4 pt-20 text-slate-400">
      {accessLanguage}
      <StyleInject /><Loader2 className="mr-2 animate-spin" size={18} /> {tr("loadingSharedReport")}
    </div>
  );
  return (
    <div lang={lang} dir={isRTL(lang) ? "rtl" : "ltr"} className="rai-body flex h-screen w-full flex-col overflow-hidden bg-[#F4F5FA] text-slate-800">
      <StyleInject />
      <Toaster />
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2 sm:px-5">
        <OctoLogo size={26} />
        <span className="text-[15px] font-bold text-slate-900">OctoMeet</span>
        <span className="hidden rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 md:inline">{tf("sharedReportBadge", { role: role === "Editor" ? "Editor" : tr("viewOnly") })}</span>
        <div className="ms-auto">{languageSelector}</div>
        <a href="/" target="_blank" rel="noreferrer" className="hidden min-h-11 items-center rounded-lg bg-violet-600 px-3 text-[12px] font-semibold text-white transition hover:bg-violet-500 sm:inline-flex">{tr("getOctoMeet")}</a>
      </header>
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-violet-100 bg-violet-50 px-4 py-2 text-sm text-slate-600 sm:px-5">
        <span role="status" aria-live="polite" className="flex items-center gap-2">
          {translationBusy && <Loader2 size={16} className="shrink-0 animate-spin" aria-hidden="true" />}
          {translationBusy ? tr("translatingReport") : translationError ? tr("reportTranslationFailed") : translation ? tf("translatedReportNotice", { language: LANGS.find(language => language.code === translation.lang)?.label || translation.lang }) : tr("originalReportNotice")}
        </span>
        {translation || translationBusy ? <button onClick={() => setTranslationRequest(null)} className="min-h-11 rounded-lg px-2 font-semibold text-violet-700 hover:bg-violet-100 focus-visible:outline-violet-500">{tr("showOriginalReport")}</button>
          : <button onClick={() => setTranslationRequest({ lang })} className="min-h-11 rounded-lg px-2 font-semibold text-violet-700 hover:bg-violet-100 focus-visible:outline-violet-500">{tr("translateReport")}</button>}
      </div>
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* Real updater: Editor mutations (action-item toggles, speaker rename) must reflect in
            this view too - a no-op left the UI stale and made unchecking items impossible. */}
        <MeetingDetail key={translation ? "translated" : "original"} meeting={shownMeeting} meetings={[shownMeeting]} shared role={translation ? "Viewer" : role} shareTok={token} canDownload={canDl} onBack={null} onUpdate={(list) => { if (translation) return; const next = Array.isArray(list) && list.find((x) => x && x.id === meeting.id); if (next) setMeeting(next); }} />
      </div>
      <footer className="shrink-0 border-t border-slate-200 bg-white px-4 py-1.5"><LegalLinks className="text-slate-400" /></footer>
    </div>
  );
}

export default function App() {
  const [meetings, setMeetings] = useState(null);
  const [view, setView] = useState(() => typeof window !== "undefined" && zoomReturn(window.location.search) ? "integrations" : "reports");
  const [activeId, setActiveId] = useState(null);
  const [askSeed, setAskSeed] = useState("");
  const [lang, setLangState] = useState("en");
  const [calTab, setCalTab] = useState("upcoming");
  const [authed, setAuthed] = useState(null);
  const [user, setUser] = useState(null);
  const [realMeetings, setRealMeetings] = useState([]);
  const [pendingDeletions, setPendingDeletions] = useState([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [folderFilter, setFolderFilter] = useState(null);
  const [orgMeeting, setOrgMeeting] = useState(null); // { id, back } company meeting opened read-only
  const [orgFolder, setOrgFolder] = useState(null);   // company folder (manual folder mode)

  const loadReal = useCallback(async () => {
    try {
      const mr = await fetch("/api/meetings", { cache: "no-store" });
      if (mr.ok) { const md = await mr.json(); setRealMeetings((md.meetings || []).map(adaptReal)); setPendingDeletions(pendingDeletionItems(md.pendingDeletions)); }
    } catch (e) { /* not connected */ }
  }, []);

  // Retro-apply analysis improvements to ALL past meetings: re-analyze any report whose
  // version is behind, from its stored transcript (no re-recording). Loops until caught up.
  const catchUpStale = useCallback(async () => {
    // Recover at most one missing Recall report on load. The POST and webhook
    // share a durable lease/cooldown; GET /meetings only reads/reconciles evidence.
    try {
      const recovery = await fetch('/api/recall/reprocess', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (recovery.ok && (await recovery.json()).processed > 0) loadReal();
    } catch (e) { /* A later load or provider webhook can retry within the server budget. */ }
    try {
      for (let i = 0; i < 12; i++) {
        const r = await fetch("/api/reprocess-stale", { method: "POST", cache: "no-store" });
        if (!r.ok) break;
        const d = await r.json();
        if (d.updated > 0) loadReal();
        if (!d.remaining || !d.updated || d.pending || d.failed) break;
      }
    } catch (e) { /* best-effort */ }
  }, [loadReal]);

  useEffect(() => {
    (async () => {
      let m = await store.get("octomeet:meetings:v1", null);
      if (!m) { m = seedMeetings(); await store.set("octomeet:meetings:v1", m); }
      setMeetings(m);
      setLangState(await store.get("octomeet:lang", "en"));
      const localAuthed = await store.get("octomeet:authed", false);
      // Check for a real backend session (Google login).
      try {
        const r = await fetch("/api/me", { cache: "no-store" });
        const d = await r.json();
        if (d && d.user) { setUser(d.user); setAuthed(true); store.set("octomeet:authed", true); loadReal(); catchUpStale(); return; }
      } catch (e) { /* backend not configured yet */ }
      setAuthed(localAuthed);
    })();
  }, []);

  // Browser tab: OctoMeet favicon + dynamic title "OctoMeet - <section>" (default Reports).
  useEffect(() => {
    const NAMES = { reports: "Reports", meeting: "Report", ask: "Ask Octo", folders: "Folders", calendar: "Calendar", "for-you": "For You", coaching: "Coaching", recommendations: "Recommendations", "meeting-policy": "Meeting Policy", integrations: "Integrations", "plan-billing": "Plan & Billing", "add-people": "Add People" };
    document.title = "OctoMeet - " + (NAMES[view] || "Reports");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#A855F7"/><stop offset="100%" stop-color="#7C3AED"/></linearGradient></defs><rect width="64" height="64" rx="15" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round"><path d="M15 23V18Q15 15 18 15H23"/><path d="M41 15H46Q49 15 49 18V23"/><path d="M15 41V46Q15 49 18 49H23"/><path d="M41 49H46Q49 49 49 46V41"/></g><g transform="translate(13 17) scale(0.52)"><path d="M44 19L58 12Q61 10.5 61 14.5V37.5Q61 41.5 58 40L44 33Z" fill="#fff"/><path d="M10 27C10 16 19 8 28 8C37 8 46 16 46 27L46 40Q43.5 46 41 46Q38.5 46 36.5 40Q34 46 32 46Q29.5 46 27.5 40Q25 46 23 46Q20.5 46 18.5 40Q16 46 14 46Q11 46 10 40Z" fill="#fff"/><rect x="25" y="16" width="6" height="20" rx="3" fill="url(#g)"/><rect x="18" y="23" width="20" height="6" rx="3" fill="url(#g)"/></g></svg>';
    try {
      let link = document.querySelector("link[rel='icon']");
      if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link); }
      link.type = "image/svg+xml";
      link.href = "data:image/svg+xml," + encodeURIComponent(svg);
    } catch (e) { /* ignore */ }
  }, [view]);

  // Live polling: keep real meetings fresh so recording/processing states and the
  // finished AI report appear automatically, the way Read.ai updates in place.
  // Adaptive cadence: poll fast (5s) while any meeting is live/processing so the finished
  // report shows up quickly, and slow (30s) when everything is settled so we don't hammer
  // the (heavy, self-healing) meetings endpoint or drain the user's battery for nothing.
  const anyActive = useMemo(
    () => (realMeetings || []).some((m) => ["scheduled", "joining", "in_call", "recording", "processing"].includes(m.status)),
    [realMeetings]
  );
  useEffect(() => {
    if (!authed) return;
    const id = setInterval(() => { loadReal(); }, anyActive ? 5000 : 30000);
    const onFocus = () => loadReal();
    window.addEventListener("focus", onFocus);
    return () => { clearInterval(id); window.removeEventListener("focus", onFocus); };
  }, [authed, loadReal, anyActive]);

  // Read.ai-style auto-join: on sign-in AND periodically, arm a Recall bot for every
  // upcoming calendar meeting. Recall joins each at its exact start time and waits in
  // the lobby until admitted - even after the app is closed. Re-arming catches meetings
  // you create while the app is open.
  useEffect(() => {
    if (!authed) return;
    let stopped = false;
    // Connect the calendar to Recall (V2) so Recall auto-schedules bots in real time.
    // arm-all is the fallback and becomes a no-op once Recall is connected.
    const run = (announce) => fetch("/api/calendar/connect-recall", { method: "POST" })
      .catch(() => {})
      .then(() => fetch("/api/calendar/arm-all", { method: "POST" }))
      .then((r) => (r && r.ok ? r.json() : null))
      .then((d) => { if (!stopped && d && d.armed > 0) { if (announce) toast(`OctoMeet prepared ${d.armed} upcoming meeting${d.armed > 1 ? "s" : ""} 🗓️`); loadReal(); } })
      .catch(() => {});
    run(true);
    const id = setInterval(() => run(false), 150000);
    return () => { stopped = true; clearInterval(id); };
  }, [authed, loadReal]);

  const login = () => { setAuthed(true); store.set("octomeet:authed", true); loadReal(); };
  const loginGoogle = () => { window.location.href = "/api/auth/google/start"; };
  const logout = async () => {
    try { await fetch("/api/auth/logout"); } catch (e) { /* ignore */ }
    setAuthed(false); setUser(null); store.set("octomeet:authed", false); setView("reports");
  };
  const setLang = (l) => { setLangState(l); store.set("octomeet:lang", l); };
  CUR_LANG = lang; // keep the module-level translator (tr) in sync for prop-less components
  const t = (k) => (TR[lang] && TR[lang][k]) || TR.en[k] || k;
  const persist = async (next) => {
    const demo = next.filter((m) => !m.real);
    const real = next.filter((m) => m.real);
    setMeetings(demo); await store.set("octomeet:meetings:v1", demo);
    setRealMeetings(real);
  };
  // Real Google user (Santiago) sees ONLY their real measured meetings - no demo/seed clutter.
  // The demo/email login still sees seeded meetings so the app isn't empty for previews.
  // Locally-created uploads (m.uploaded) must stay visible for signed-in users too, or the
  // upload flow ends on a blank screen (active id points at a filtered-out meeting).
  // Company in manual folder mode: a meeting is only in the company folder its owner (or an admin) filed it in
  // (org_folder_id); the AI category and personal folders are not used as folders.
  const manualFolders = user?.org?.folderMode === "manual";
  const orgFolderNames = useMemo(() => new Map((user?.org?.folders || []).map((f) => [f.id, f.name])), [user]);
  const allMeetings = useMemo(() => {
    const list = user ? [...realMeetings, ...(meetings || []).filter((m) => m.uploaded)] : [...realMeetings, ...(meetings || [])];
    if (!manualFolders) return list;
    return list.map((m) => { if (!m.real) return m; const name = orgFolderNames.get(m.orgFolderId) || null; return { ...m, folders: name ? [name] : [], folder: name }; });
  }, [realMeetings, meetings, user, manualFolders, orgFolderNames]);
  const active = useMemo(() => allMeetings.find((m) => m.id === activeId), [allMeetings, activeId]);
  const [shareIntent, setShareIntent] = useState(false);
  const [gmailNudge, setGmailNudge] = useState(true);
  const [calendarNudge, setCalendarNudge] = useState(true);
  const [mailboxLinkCopied, setMailboxLinkCopied] = useState(false);
  const [navPinned, setNavPinned] = useState(false); // sidebar pinned open -> main content shifts to make room (no overlap)
  // White-label: the browser tab shows the company name.
  useEffect(() => { if (user && user.org && user.org.name) document.title = user.org.name; }, [user && user.org && user.org.name]);
  // Deep link from Google Calendar / the Chrome extension: /?meeting=<id> opens that report once loaded.
  const deepLinkRef = useRef(typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("meeting") : null);
  useEffect(() => {
    const id = deepLinkRef.current;
    if (!id || !authed || !(realMeetings || []).some((x) => x.id === id)) return;
    deepLinkRef.current = null;
    setActiveId(id); setShareIntent(false); setView("meeting");
    try { const u = new URL(window.location.href); u.searchParams.delete("meeting"); window.history.replaceState(null, "", u.toString()); } catch (e) { /* ignore */ }
  }, [realMeetings, authed]);
  const openMeeting = (id, opts) => { setActiveId(id); setShareIntent(!!(opts && opts.share)); setView("meeting"); };
  // A meeting from the company lists: your own opens as usual, a colleague's opens read-only.
  const openCompanyMeeting = (m) => {
    if (m.mine && allMeetings.some((x) => x.id === m.id)) { openMeeting(m.id); return; }
    setOrgMeeting({ id: m.id, back: view }); setView("org-meeting");
  };
  const renameMeeting = async (m, title) => {
    persist(allMeetings.map((x) => (x.id === m.id ? { ...x, title } : x)));
    if (m.real) { try { await fetch("/api/meeting-rename", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: m.id, title }) }); } catch (e) { /* ignore */ } }
  };
  const deleteMeeting = async (m) => {
    try {
      const result = m.real ? await requestDeletion("/api/meeting-delete", { meetingId: m.id }) : { pending: false };
      setPendingDeletions(previous => result.pending ? pendingDeletionItems([...previous, { id: m.id }]) : previous.filter(item => item.id !== m.id));
      await persist(allMeetings.filter((x) => x.id !== m.id));
      toast(deletionMessage(result, { lang }));
      return true;
    } catch {
      toast(lang === "es" ? "No se pudo confirmar la eliminación. Reintentá." : "Deletion could not be confirmed. Try again.");
      return false;
    }
  };
  const goAsk = (q) => { setAskSeed(q || ""); setView("ask"); };
  const handleUploadSave = useCallback(async (m) => {
    await persist([m, ...meetings]); setUploadOpen(false); setActiveId(m.id); setView("meeting");
  }, [meetings]);
  // A real audio/video upload was accepted for transcription: close the modal and let the new
  // "processing" meeting surface in Reports, updating to done when AssemblyAI finishes.
  const handleMediaUploaded = (meetingId) => {
    setUploadOpen(false); setView("reports");
    toast("Transcribing your upload - the report will appear in Reports shortly.");
    try { loadReal && loadReal(); } catch (e) {}
  };

  // Public shared-report link (?share=token): a login-free, read-only view of ONE report.
  // Bypasses the auth gate entirely so invited people never hit Google sign-in.
  const shareToken = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("share") : null;
  if (shareToken) return <SharedReportView token={shareToken} lang={lang} setLang={setLang} />;

  if (authed === null || !meetings) {
    return (
      <div className="rai-body flex h-screen items-center justify-center bg-slate-50 text-slate-400">
        <StyleInject /><Loader2 className="mr-2 animate-spin" size={18} /> Loading OctoMeet AI…
      </div>
    );
  }
  if (!authed) return <LoginView onLogin={login} onGoogle={loginGoogle} />;

  return (
    <div dir={isRTL(lang) ? "rtl" : "ltr"} className="rai-body relative flex h-screen w-full overflow-hidden bg-[#F4F5FA] text-slate-800">
      <StyleInject />
      <Toaster />
      <Sidebar view={view} setView={setView} t={t} lang={lang} setLang={setLang} user={user} pinned={navPinned} setPinned={setNavPinned} openScheduling={() => { setCalTab("scheduling"); setView("calendar"); }} />
      {/* Reserve the collapsed width always; when PINNED, shift content to the expanded width so the
          sidebar never covers the header/cards. Hover-preview stays an overlay (no full-page reflow). */}
      <main className={"flex flex-1 flex-col overflow-hidden transition-[padding] duration-200 " + (navPinned ? "pl-60" : "pl-[68px]")}>
        {/* Every user: without Calendar read access the bot never detects or joins a meeting (Google lets people
            untick that box at sign-in). The plain sign-in asks for it again and keeps any earlier grant. */}
        {user && user.calendarReady === false && calendarNudge && (
          <div role="alert" className="flex items-center gap-3 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-[13px] text-amber-900">
            <Calendar size={15} className="shrink-0 text-amber-600" />
            <span className="flex-1">{tr("calendarNudgeMsg")}</span>
            <button onClick={() => { window.location.href = "/api/auth/google/start"; }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-violet-500">{tr("calendarNudgeCta")}</button>
            <button aria-label={tr("dismiss")} onClick={() => setCalendarNudge(false)} className="text-amber-500 transition hover:text-amber-700"><X size={16} /></button>
          </div>
        )}
        {/* Admins only: the bot mailbox sends every report email. When Google stops renewing its access the
            emails wait in the queue; this says so right away instead of failing silently (it happened for months). */}
        {user && user.internal && user.botMailboxReady === false && (
          <div role="alert" className="flex items-center gap-3 border-b border-red-200 bg-red-50 px-6 py-2.5 text-[13px] text-red-900">
            <Mail size={15} className="shrink-0 text-red-600" />
            <span className="flex-1">{tr("botMailboxMsg")}</span>
            <button onClick={async () => { try { await navigator.clipboard.writeText(window.location.origin + "/api/auth/google/start?perm=full"); setMailboxLinkCopied(true); setTimeout(() => setMailboxLinkCopied(false), 2000); } catch (e) {} }} className="flex items-center gap-1.5 rounded-lg bg-red-600 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-red-500">{mailboxLinkCopied ? <Check size={13} /> : <Copy size={13} />}{tr(mailboxLinkCopied ? "botMailboxCopied" : "botMailboxCopy")}</button>
          </div>
        )}
        {user && user.internal && user.gmailReady === false && gmailNudge && (
          <div className="flex items-center gap-3 border-b border-amber-200 bg-amber-50 px-6 py-2.5 text-[13px] text-amber-900">
            <Mail size={15} className="shrink-0 text-amber-600" />
            <span className="flex-1">{tr("gmailNudgeMsg")}</span>
            <button onClick={() => { window.location.href = "/api/auth/google/start?perm=full"; }} className="rounded-lg bg-violet-600 px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-violet-500">{tr("reconnectGoogle")}</button>
            <button onClick={() => setGmailNudge(false)} className="text-amber-500 transition hover:text-amber-700"><X size={16} /></button>
          </div>
        )}
        {view === "reports" && <ReportsList meetings={allMeetings} pendingDeletions={pendingDeletions} onOpen={openMeeting} onUpload={() => setUploadOpen(true)} onAsk={goAsk} t={t} onRefresh={loadReal} folderFilter={folderFilter} onClearFolder={() => setFolderFilter(null)} user={user} onRename={renameMeeting} onDelete={deleteMeeting} />}
        {view === "meeting" && active && <MeetingDetail meeting={active} onBack={() => setView("reports")} onUpdate={persist} meetings={allMeetings} initialShare={shareIntent} onRename={renameMeeting} onDelete={async (m) => { if (await deleteMeeting(m)) setView("reports"); }} user={user} />}
        {view === "ask" && <ChatView meetings={allMeetings} onOpen={openMeeting} seed={askSeed} />}
        {view === "add-people" && <CreateWorkspace onCancel={() => setView("reports")} onDone={() => setView("reports")} />}
        {view === "plans" && <PlansView onBack={() => setView("plan-billing")} plan={user?.plan} />}
        {view === "plan-billing" && <PlanBillingView onBack={() => setView("reports")} onComparePlans={() => setView("plans")} user={user} />}
        {view === "account" && <AccountSettings onBack={() => setView("reports")} lang={lang} setLang={setLang} user={user} onOrgUpdated={(org) => setUser((u) => (u ? { ...u, org: { ...(u.org || {}), ...org } } : u))} />}
        {view === "support" && <SupportView onBack={() => setView("reports")} />}
        {view === "logout" && <LogoutView onCancel={() => setView("reports")} onLogout={logout} />}
        {view === "folders" && <FoldersView onAsk={goAsk} meetings={allMeetings} onOpenFolder={(name) => { setFolderFilter(name); setView("reports"); }} onOpenCompanyFolder={(f) => { setOrgFolder(f); setView("org-folder"); }} onManageFolders={() => setView("org-admin")} user={user} />}
        {view === "org-folder" && orgFolder && <OrgFolderView folder={orgFolder} onBack={() => setView("folders")} onOpen={openCompanyMeeting} />}
        {view === "org-admin" && (user?.org?.isAdmin || user?.org?.role === "admin") && <OrgAdminConsole user={user} onOpenMeeting={openCompanyMeeting} />}
        {view === "org-meeting" && orgMeeting && <OrgMeetingView id={orgMeeting.id} user={user} onBack={() => setView(orgMeeting.back || "reports")} />}
        {view === "calendar" && <CalendarView onAsk={goAsk} initialTab={calTab} meetings={allMeetings} onOpen={openMeeting} user={user} />}
        {view === "for-you" && <ForYouView meetings={allMeetings} onOpen={openMeeting} onAsk={goAsk} user={user} />}
        {view === "coaching" && <CoachingView meetings={allMeetings} onOpen={openMeeting} onAsk={goAsk} user={user} />}
        {view === "recommendations" && <RecommendationsView meetings={allMeetings} onOpen={openMeeting} onAsk={goAsk} user={user} />}
        {view === "integrations" && <IntegrationsView onAsk={goAsk} />}
        {view === "meeting-policy" && <MeetingPolicyView onAsk={goAsk} user={user} />}
      </main>
      {uploadOpen && <UploadModal onClose={() => setUploadOpen(false)} onSave={handleUploadSave} onUploaded={handleMediaUploaded} />}
      {user && user.org && user.org.role === "admin" && !user.org.setupDone && <OrgOnboarding org={user.org} onDone={(org) => setUser((u) => (u ? { ...u, org: { ...(u.org || {}), ...org } } : u))} />}
    </div>
  );
}

/* ===================== COMPANY ADMIN CONSOLE (Administración) ===================== */
// Company admins (organizations.admin_emails / org_role admin) manage their own company here: people, teams,
// folders (AI or manual), every member's meetings (read-only) and policies. Server: api/org-admin.js,
// api/org-meetings.js; the read rule lives in api/lib/org-access.js.
const OA_ERRORS = {
  email_outside_company: "oaErrOutside", member_of_another_company: "oaErrOtherCompany", last_admin: "oaErrLastAdmin",
  cannot_remove_yourself: "oaErrSelf", invalid_email: "oaErrEmail", invalid_drive: "oaErrDrive", busy_try_again: "oaErrBusy",
  drive_not_configured: "orgDriveNotSet", drive_managed_by_octomeet: "orgDriveManaged",
  too_many_teams: "oaErrTooMany", too_many_team_members: "oaErrTooMany", too_many_folders: "oaErrTooMany", too_many_overrides: "oaErrTooMany", too_many_removed: "oaErrTooMany",
  "org admin only": "oaErrForbidden",
};
const oaError = (code) => tr(OA_ERRORS[code] || "oaErrGeneric");
async function orgAdminCall(body) {
  const r = await fetch("/api/org-admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "unavailable");
  return d;
}
const oaDay = (iso) => (iso ? new Date(iso).toLocaleDateString(LOC(), { day: "2-digit", month: "short", year: "numeric" }) : "");
const emailDomainOf = (e) => String(e || "").trim().toLowerCase().split("@")[1] || "";
// Same list as the server (api/lib/recap-prefs.js, api/lib/link-access.js).
const PUBLIC_MAIL_RE = /^(gmail|googlemail|hotmail|outlook|live|msn|yahoo|ymail|rocketmail|icloud|me|mac|aol|proton|protonmail|pm|gmx|zoho|yandex|mail|fastmail|tutanota|hey|qq|163|126)\./i;
// Domains that count as "my organization" for share friction: the company's domains, else my own work domain.
function myCompanyDomains(user) {
  if (user?.org?.domains?.length) return user.org.domains.map((d) => String(d).toLowerCase());
  const own = emailDomainOf(user?.email);
  return own && !PUBLIC_MAIL_RE.test(own) ? [own] : [];
}

// Small confirmation dialog. Cancel is focused first: the risky choice always takes a deliberate click.
function ConfirmDialog({ title, body, confirmLabel, tone = "warn", onConfirm, onCancel }) {
  const id = useId();
  useEffect(() => { const k = (e) => { if (e.key === "Escape") onCancel(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onCancel]);
  return createPortal(
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/40 p-4" onClick={onCancel}>
      <div role="alertdialog" aria-modal="true" aria-labelledby={id} className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-3">
          <div className={"flex h-9 w-9 shrink-0 items-center justify-center rounded-full " + (tone === "danger" ? "bg-rose-50 text-rose-600" : "bg-amber-50 text-amber-600")}><AlertTriangle size={18} /></div>
          <div className="min-w-0">
            <h3 id={id} className="text-base font-bold text-slate-900">{title}</h3>
            <p className="mt-1 break-words text-[13px] leading-relaxed text-slate-600">{body}</p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button autoFocus onClick={onCancel} className="rounded-lg px-3.5 py-2 text-[13px] font-semibold text-slate-600 transition hover:bg-slate-100">{tr("cancel")}</button>
          <button onClick={onConfirm} className={"rounded-lg px-3.5 py-2 text-[13px] font-semibold text-white transition " + (tone === "danger" ? "bg-rose-600 hover:bg-rose-500" : "bg-amber-600 hover:bg-amber-500")}>{confirmLabel}</button>
        </div>
      </div>
    </div>, document.body);
}

// Who gets the report after each meeting: one choice, "Only me" by default. Sharing outside the organization
// is the last option, looks different and needs a confirmation (api/lib/recap-prefs.js).
function ShareLevelPicker({ value, onChange, externalAllowed = true, domain }) {
  const [confirm, setConfirm] = useState(false);
  const opts = [
    { k: "me", icon: Lock, title: tr("shareMe"), desc: tr("shareMeDesc"), badge: tr("shareDefaultBadge") },
    { k: "org", icon: Users, title: tr("shareOrg"), desc: tf("shareOrgDesc", { domain }) },
    { k: "external", icon: Globe, title: tr("shareExt"), desc: externalAllowed ? tf("shareExtDesc", { domain }) : tr("shareExtOff"), warn: true, disabled: !externalAllowed },
  ];
  const pick = (k) => { if (k === value) return; if (k === "external") setConfirm(true); else onChange(k); };
  return (
    <div role="radiogroup" aria-label={tr("shareWho")} className="space-y-2">
      {opts.map((o) => {
        const on = value === o.k;
        return (
          <button key={o.k} type="button" role="radio" aria-checked={on} disabled={o.disabled} onClick={() => pick(o.k)}
            className={"flex w-full items-start gap-3 rounded-xl border p-4 text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 " +
              (on ? (o.warn ? "border-amber-400 bg-amber-50/60" : "border-violet-400 bg-violet-50/60") : "border-slate-200 bg-white hover:border-slate-300") +
              (o.disabled ? " cursor-not-allowed opacity-60" : "") + (o.warn ? " mt-4" : "")}>
            <span className={"mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 " + (on ? (o.warn ? "border-amber-500" : "border-violet-600") : "border-slate-300")}>
              {on && <span className={"h-2 w-2 rounded-full " + (o.warn ? "bg-amber-500" : "bg-violet-600")} />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-800">
                <o.icon size={14} className={o.warn ? "text-amber-600" : "text-slate-400"} />{o.title}
                {o.badge && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-semibold text-slate-500">{o.badge}</span>}
              </span>
              <span className="mt-0.5 block text-[13px] leading-relaxed text-slate-500">{o.desc}</span>
            </span>
          </button>
        );
      })}
      {confirm && <ConfirmDialog title={tr("extConfirmTitle")} body={tf("extConfirmLevel", { domain })} confirmLabel={tr("extConfirmCta")}
        onCancel={() => setConfirm(false)} onConfirm={() => { setConfirm(false); onChange("external"); }} />}
    </div>
  );
}

// Read-only list of company meetings (Administración > Reuniones, company folders).
// folderOptions: [{ id, name }] company folders (manual mode); rows carry org_folder_id and folder_name.
function OrgMeetingsTable({ rows, onOpen, showOwner = true, folderOptions = null, onFolderChange }) {
  if (!rows.length) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className={"grid items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400 " + (showOwner ? "grid-cols-[1fr_180px_170px_110px]" : "grid-cols-[1fr_170px_110px]")}>
        <div>{tr("oaColMeeting")}</div>{showOwner && <div>{tr("oaColOwner")}</div>}<div>{tr("oaColFolder")}</div><div>{tr("oaColDate")}</div>
      </div>
      {rows.map((m) => {
        const folderId = m.org_folder_id || "", folder = m.folder_name || "";
        return (
          <div key={m.id} className={"grid items-center gap-3 border-b border-slate-100 px-4 py-2.5 last:border-0 " + (showOwner ? "grid-cols-[1fr_180px_170px_110px]" : "grid-cols-[1fr_170px_110px]")}>
            <button onClick={() => onOpen(m)} className="min-w-0 truncate text-left text-[13.5px] font-medium text-slate-800 hover:text-violet-700 hover:underline">{m.title || "Meeting"}</button>
            {showOwner && <div className="flex min-w-0 items-center gap-2"><Avatar name={m.owner?.name || m.owner?.email} email={m.owner?.email} size={22} /><span className="truncate text-[12.5px] text-slate-600">{m.mine ? tr("oaYou") : (m.owner?.name || m.owner?.email)}</span></div>}
            <div className="min-w-0">
              {folderOptions && onFolderChange ? (
                <select value={folderId} onChange={(e) => onFolderChange(m, e.target.value)} aria-label={tr("oaColFolder")} className="w-full truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-[12.5px] text-slate-600 outline-none focus:border-violet-400">
                  <option value="">{tr("oaUnfiled")}</option>
                  {folderId && !folderOptions.some((f) => f.id === folderId) && <option value={folderId}>{folder || folderId}</option>}
                  {folderOptions.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              ) : <span className="truncate text-[12.5px] text-slate-500">{folder || m.category || tr("oaUnfiled")}</span>}
            </div>
            <div className="text-[12.5px] text-slate-500">{oaDay(m.start_time)}</div>
          </div>
        );
      })}
    </div>
  );
}

function OrgAdminConsole({ user, onOpenMeeting }) {
  const [state, setState] = useState(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState("users");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    fetch("/api/org-admin", { cache: "no-store" })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || "unavailable"); setState(d); setErr(""); })
      .catch((e) => setErr(oaError(e.message)));
  }, []);
  useEffect(load, [load]);
  const act = async (body, okMsg) => {
    setBusy(true);
    try { setState(await orgAdminCall(body)); toast(okMsg || tr("oaSaved")); return true; }
    catch (e) { toast(oaError(e.message)); return false; }
    finally { setBusy(false); }
  };
  const TABS = [["users", tr("oaTabUsers"), Users], ["teams", tr("oaTabTeams"), UsersRound], ["folders", tr("oaTabFolders"), Folder], ["meetings", tr("oaTabMeetings"), ClipboardList], ["policies", tr("oaTabPolicies"), ShieldCheck]];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="border-b border-slate-200 bg-white px-6 pt-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-600"><Building2 size={20} /></div>
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-slate-900">{tr("orgAdmin")}</h1>
            <p className="truncate text-[13px] text-slate-500">{tf("oaSubtitle", { org: state?.org?.name || user?.org?.name || "" })}</p>
          </div>
        </div>
        <div role="tablist" aria-label={tr("orgAdmin")} className="mt-4 flex gap-1 overflow-x-auto">
          {TABS.map(([k, label, Icon]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}
              className={"flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2.5 text-[13px] font-semibold transition " + (tab === k ? "border-violet-600 text-violet-700" : "border-transparent text-slate-500 hover:text-slate-800")}>
              <Icon size={14} /> {label}
            </button>
          ))}
        </div>
      </div>
      <div className="mx-auto max-w-5xl px-6 py-6">
        {err && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-800">{err}</div>}
        {!state && !err && <div className="flex justify-center py-16"><Loader2 size={22} className="animate-spin text-violet-500" /></div>}
        {state && tab === "users" && <OaUsers state={state} act={act} busy={busy} />}
        {state && tab === "teams" && <OaTeams state={state} act={act} busy={busy} />}
        {state && tab === "folders" && <OaFolders state={state} act={act} busy={busy} />}
        {state && tab === "meetings" && <OaMeetings state={state} onOpen={onOpenMeeting} />}
        {state && tab === "policies" && <OaPolicies state={state} act={act} busy={busy} />}
      </div>
    </div>
  );
}

function OaUsers({ state, act, busy }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("member");
  const [removing, setRemoving] = useState(null);
  const [teamsFor, setTeamsFor] = useState(null); // email whose teams are being edited
  const [userTab, setUserTab] = useState("active"); // active | invitees | deactivated
  const [search, setSearch] = useState("");
  const domains = state.org.domains || [];
  const teams = state.settings.teams || [];
  const teamName = (id) => teams.find((t) => t.id === id)?.name;
  const active = state.members.filter((m) => !m.pending);
  const invitees = state.members.filter((m) => m.pending);
  const deactivated = (state.settings.removed || []).map((e) => ({ email: e }));
  const q = search.trim().toLowerCase();
  const matches = (m) => !q || (m.email || "").toLowerCase().includes(q) || (m.name || "").toLowerCase().includes(q);
  const shown = (userTab === "active" ? active : userTab === "invitees" ? invitees : deactivated).filter(matches);
  const add = async (e) => {
    e.preventDefault();
    if (!email.trim()) return;
    if (await act({ action: "addMember", email: email.trim(), role }, tr("oaUserAdded"))) { setEmail(""); setRole("member"); }
  };
  const toggleTeam = (m, id) => {
    const next = m.teams.includes(id) ? m.teams.filter((x) => x !== id) : [...m.teams, id];
    act({ action: "updateMember", email: m.email, teams: next });
  };
  const restore = (addr) => act({ action: "addMember", email: addr, role: "member" }, tr("oaRestored"));
  const TabBtn = ({ k, label, count }) => (
    <button onClick={() => setUserTab(k)} className={"flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-medium transition " + (userTab === k ? "bg-white text-slate-800 shadow-sm" : "text-slate-500 hover:text-slate-700")}>
      {label}<span className={"rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold " + (userTab === k ? "bg-violet-100 text-violet-700" : "bg-slate-200 text-slate-600")}>{count}</span>
    </button>
  );
  const emptyLabel = q ? tr("oaNoMatchUsers") : userTab === "invitees" ? tr("oaNoInvitees") : userTab === "deactivated" ? tr("oaNoDeactivated") : "";
  return (
    <div className="space-y-4">
      {userTab === "active" && (
        <form onSubmit={add} className="rounded-xl border border-slate-200 bg-white p-4">
          <label htmlFor="oa-add-email" className="text-sm font-semibold text-slate-800">{tr("oaAddUser")}</label>
          <p className="mt-0.5 text-[12.5px] text-slate-500">{tf("oaAddHint", { domains: domains.map((d) => "@" + d).join(", "), org: state.org.name })}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <input id="oa-add-email" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder={"name@" + (domains[0] || "company.com")}
              className="min-w-[220px] flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[13px] outline-none focus:border-violet-400" />
            <select value={role} onChange={(e) => setRole(e.target.value)} aria-label={tr("oaRole")} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[13px] text-slate-700 outline-none focus:border-violet-400">
              <option value="member">{tr("oaRoleMember")}</option><option value="admin">{tr("oaRoleAdmin")}</option>
            </select>
            <button type="submit" disabled={busy || !email.trim()} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <UserPlus size={14} />} {tr("oaAdd")}
            </button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          <TabBtn k="active" label={tr("oaUsersActive")} count={active.length} />
          <TabBtn k="invitees" label={tr("oaUsersInvitees")} count={invitees.length} />
          <TabBtn k="deactivated" label={tr("oaUsersDeactivated")} count={deactivated.length} />
        </div>
        <div className="relative min-w-[220px] flex-1 sm:flex-none">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("oaSearchUsersPh")}
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-2.5 text-[12.5px] outline-none focus:border-violet-400 sm:w-[240px]" />
        </div>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        {userTab !== "deactivated" ? (
          <>
            <div className="grid min-w-[980px] grid-cols-[1.4fr_120px_160px_1fr_90px_80px_44px] items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">
              <div>{tr("oaPerson")}</div><div>{tr("oaRole")}</div><div>{tr("oaTabTeams")}</div><div>{tr("oaViewAccess")}</div><div className="text-right">{tr("oaSharedCalls")}</div><div>{tr("oaDownloadCol")}</div><div />
            </div>
            {shown.map((m) => (
              <div key={m.email} className="grid min-w-[980px] grid-cols-[1.4fr_120px_160px_1fr_90px_80px_44px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={m.name || m.email} email={m.email} picture={m.picture} size={30} />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-medium text-slate-800">{m.name || m.email}{m.me && <span className="ml-1.5 text-[11px] font-normal text-slate-400">({tr("oaYou")})</span>}</div>
                    <div className="truncate text-[12px] text-slate-500">{m.pending ? <span className="text-amber-700">{tr("oaPending")}</span> : m.email}</div>
                  </div>
                </div>
                <select value={m.role} disabled={busy} onChange={(e) => act({ action: "updateMember", email: m.email, role: e.target.value })} aria-label={tr("oaRole") + " " + m.email}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[12.5px] text-slate-700 outline-none focus:border-violet-400 disabled:opacity-60">
                  <option value="member">{tr("oaRoleMember")}</option><option value="admin">{tr("oaRoleAdmin")}</option>
                </select>
                <div className="relative min-w-0">
                  <button onClick={() => setTeamsFor(teamsFor === m.email ? null : m.email)} disabled={!teams.length} aria-expanded={teamsFor === m.email} aria-label={tf("oaEditTeams", { name: m.name || m.email })}
                    className="flex w-full items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-left text-[12.5px] text-slate-600 transition hover:bg-slate-50 disabled:cursor-default disabled:hover:bg-white">
                    <span className="flex-1 truncate">{m.teams.length ? m.teams.map(teamName).filter(Boolean).join(", ") : tr("oaNoTeam")}</span>
                    {teams.length > 0 && <ChevronDown size={13} className="shrink-0 text-slate-400" />}
                  </button>
                  {teamsFor === m.email && (<>
                    <div className="fixed inset-0 z-40" onClick={() => setTeamsFor(null)} />
                    <div className="absolute left-0 z-50 mt-1 max-h-60 w-56 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl">
                      {teams.map((t) => (
                        <button key={t.id} onClick={() => toggleTeam(m, t.id)} disabled={busy} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-50">
                          <span className={"flex h-4 w-4 shrink-0 items-center justify-center rounded border " + (m.teams.includes(t.id) ? "border-violet-600 bg-violet-600" : "border-slate-300")}>{m.teams.includes(t.id) && <Check size={11} className="text-white" />}</span>
                          <span className="truncate">{t.name}</span>
                        </button>
                      ))}
                    </div>
                  </>)}
                </div>
                <div className="truncate text-[12.5px] text-slate-600" title={Array.isArray(m.viewAccess) ? m.viewAccess.map((f) => f.name).join(", ") : ""}>
                  {m.viewAccess === "all"
                    ? <span className="inline-flex items-center gap-1 rounded-md bg-violet-50 px-2 py-0.5 text-[11.5px] font-medium text-violet-700">{tr("oaViewAll")}</span>
                    : (Array.isArray(m.viewAccess) && m.viewAccess.length
                        ? m.viewAccess.map((f) => f.name).join(", ")
                        : <span className="text-slate-400">{tr("oaViewOwnOnly")}</span>)}
                </div>
                <div className="text-right text-[12.5px] tabular-nums text-slate-700">{typeof m.sharedCalls === "number" ? m.sharedCalls : 0}</div>
                <div>
                  {m.role === "admin" ? <span className="text-[12px] text-slate-400">{tr("oaAlways")}</span>
                    : <Toggle on={!!m.download} onChange={(v) => act({ action: "updateMember", email: m.email, download: v })} />}
                </div>
                <div className="flex justify-end">
                  {!m.me && <button onClick={() => setRemoving(m)} title={tr("oaRemove")} aria-label={tr("oaRemove") + " " + m.email} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>}
                </div>
              </div>
            ))}
            {!shown.length && <div className="px-4 py-8 text-center text-[13px] text-slate-400">{emptyLabel}</div>}
          </>
        ) : (
          <>
            <div className="grid min-w-[480px] grid-cols-[1fr_140px] items-center gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">
              <div>{tr("oaPerson")}</div><div />
            </div>
            {shown.map((m) => (
              <div key={m.email} className="grid min-w-[480px] grid-cols-[1fr_140px] items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
                <div className="truncate text-[13px] text-slate-600">{m.email}</div>
                <div className="flex justify-end">
                  <button onClick={() => restore(m.email)} disabled={busy} className="rounded-lg border border-slate-200 px-3 py-1.5 text-[12.5px] font-medium text-violet-700 transition hover:border-violet-200 hover:bg-violet-50 disabled:opacity-50">{tr("oaRestore")}</button>
                </div>
              </div>
            ))}
            {!shown.length && <div className="px-4 py-8 text-center text-[13px] text-slate-400">{emptyLabel}</div>}
          </>
        )}
      </div>
      {removing && <ConfirmDialog tone="danger" title={tf("oaRemoveTitle", { email: removing.email })} body={tf("oaRemoveBody", { org: state.org.name })} confirmLabel={tr("oaRemove")}
        onCancel={() => setRemoving(null)} onConfirm={() => { const e = removing.email; setRemoving(null); act({ action: "removeMember", email: e }); }} />}
    </div>
  );
}

function OaTeams({ state, act, busy }) {
  const [teams, setTeams] = useState(() => state.settings.teams.map((t) => ({ ...t })));
  const [drafts, setDrafts] = useState({});
  useEffect(() => { setTeams(state.settings.teams.map((t) => ({ ...t }))); }, [state.settings.teams]);
  const dirty = JSON.stringify(teams) !== JSON.stringify(state.settings.teams);
  const listId = useId();
  const update = (i, patch) => setTeams((ts) => ts.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  const addMember = (i) => {
    const e = String(drafts[i] || "").trim().toLowerCase();
    if (!e) return;
    update(i, { members: [...new Set([...teams[i].members, e])] });
    setDrafts((d) => ({ ...d, [i]: "" }));
  };
  const save = () => act({ action: "saveTeams", teams: teams.filter((t) => t.name.trim()).map((t) => ({ id: t.id, name: t.name.trim(), members: t.members })) });
  return (
    <div className="space-y-3">
      <datalist id={listId}>{state.members.map((m) => <option key={m.email} value={m.email}>{m.name}</option>)}</datalist>
      {!teams.length && <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-[13px] text-slate-500">{tr("oaNoTeamsYet")}</p>}
      {teams.map((t, i) => (
        <div key={t.id || "new" + i} className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center gap-2">
            <input value={t.name} onChange={(e) => update(i, { name: e.target.value })} placeholder={tr("oaTeamName")} aria-label={tr("oaTeamName")} maxLength={60}
              className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[13.5px] font-semibold text-slate-800 outline-none focus:border-violet-400" />
            <button onClick={() => setTeams((ts) => ts.filter((_, j) => j !== i))} title={tr("oaDeleteTeam")} aria-label={tr("oaDeleteTeam")} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {!t.members.length && <span className="text-[12.5px] text-slate-400">{tr("oaNoMembersYet")}</span>}
            {t.members.map((e) => (
              <span key={e} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[12px] font-medium text-slate-700">{e}
                <button onClick={() => update(i, { members: t.members.filter((x) => x !== e) })} aria-label={tr("oaRemove") + " " + e} className="text-slate-400 hover:text-slate-700"><X size={12} /></button>
              </span>
            ))}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); addMember(i); }} className="mt-2 flex gap-2">
            <input list={listId} type="email" value={drafts[i] || ""} onChange={(e) => setDrafts((d) => ({ ...d, [i]: e.target.value }))} placeholder={tr("oaAddMemberPh")} aria-label={tr("oaAddMemberPh")}
              className="flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] outline-none focus:border-violet-400" />
            <button type="submit" className="rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-semibold text-slate-600 transition hover:bg-slate-50"><Plus size={14} /></button>
          </form>
        </div>
      ))}
      <div className="flex items-center justify-between gap-2 pt-1">
        <button onClick={() => setTeams((ts) => [...ts, { name: "", members: [] }])} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Plus size={14} /> {tr("oaNewTeam")}</button>
        <div className="flex items-center gap-3">
          {dirty && <span className="text-[12px] text-amber-700">{tr("oaUnsaved")}</span>}
          <button onClick={save} disabled={busy || !dirty} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{tr("oaSaveChanges")}</button>
        </div>
      </div>
      {state.settings.teams.length > 0 && <OaTeamPolicies state={state} act={act} busy={busy} />}
    </div>
  );
}

// Per-team × meeting-type (external/internal/unscheduled) capture and visibility matrix. The settings surface
// is live; the bot scheduler still uses the org-wide captureMode for now - enforcement of these per-team rules
// lands in a follow-up. Each cell has a lock the superadmin can enable to prevent further edits.
function OaTeamPolicies({ state, act, busy }) {
  const teams = state.settings.teams || [];
  const saved = state.settings.teamPolicies || {};
  const [draft, setDraft] = useState(() => JSON.parse(JSON.stringify(saved)));
  useEffect(() => { setDraft(JSON.parse(JSON.stringify(state.settings.teamPolicies || {}))); }, [state.settings.teamPolicies]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const KINDS = [["external", tr("oaKindExternal")], ["internal", tr("oaKindInternal")], ["unscheduled", tr("oaKindUnscheduled")]];
  const CAP = [["on", tr("oaCapOn")], ["optional", tr("oaCapOptional")], ["off", tr("oaCapOff")]];
  const VIS = [["all", tr("oaVisAll")], ["team", tr("oaVisTeam")], ["off", tr("oaVisOff")]];
  const cellOf = (teamId, kind) => draft[teamId]?.[kind] || {};
  const setCell = (teamId, kind, patch) => setDraft((d) => {
    const next = { ...d, [teamId]: { ...(d[teamId] || {}) } };
    const cell = { ...(next[teamId][kind] || {}), ...patch };
    // Drop empty cells so the stored object stays sparse.
    const keep = cell.capture || cell.visibility || (cell.locked && cell.locked.length);
    if (keep) next[teamId][kind] = cell; else delete next[teamId][kind];
    if (!Object.keys(next[teamId]).length) delete next[teamId];
    return next;
  });
  const toggleLock = (teamId, kind, key) => {
    const cell = cellOf(teamId, kind);
    const cur = new Set(cell.locked || []);
    if (cur.has(key)) cur.delete(key); else cur.add(key);
    setCell(teamId, kind, { locked: [...cur] });
  };
  const locked = (teamId, kind, key) => (cellOf(teamId, kind).locked || []).includes(key);
  const save = () => act({ action: "saveTeamPolicies", teamPolicies: draft }, tr("oaSaved"));
  return (
    <div className="mt-6 rounded-xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 bg-slate-50 px-4 py-3">
        <div className="text-sm font-semibold text-slate-800">{tr("oaTeamPoliciesTitle")}</div>
        <p className="mt-0.5 text-[12.5px] text-slate-500">{tr("oaTeamPoliciesDesc")}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-[12.5px]">
          <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 px-3 py-2 text-left">{tr("oaTabTeams")}</th>
              {KINDS.map(([k, label]) => (<th key={k} className="px-3 py-2 text-left">{label}</th>))}
            </tr>
          </thead>
          <tbody>
            {teams.map((t) => (
              <tr key={t.id} className="border-t border-slate-100">
                <td className="sticky left-0 z-10 bg-white px-3 py-2 font-medium text-slate-700">{t.name}</td>
                {KINDS.map(([kind]) => {
                  const c = cellOf(t.id, kind);
                  return (
                    <td key={kind} className="px-3 py-2 align-top">
                      <div className="flex items-center gap-1.5">
                        <select value={c.capture || ""} disabled={busy} onChange={(e) => setCell(t.id, kind, { capture: e.target.value || null })}
                          aria-label={`${tr("oaCapture")} ${t.name} ${kind}`}
                          className="min-w-[110px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-700 outline-none focus:border-violet-400 disabled:opacity-60">
                          <option value="">{tr("oaInherit")}</option>
                          {CAP.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                        </select>
                        <button type="button" onClick={() => toggleLock(t.id, kind, "capture")} disabled={busy}
                          title={locked(t.id, kind, "capture") ? tr("oaUnlock") : tr("oaLock")}
                          aria-label={locked(t.id, kind, "capture") ? tr("oaUnlock") : tr("oaLock")}
                          className={"flex h-7 w-7 shrink-0 items-center justify-center rounded border " + (locked(t.id, kind, "capture") ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-400 hover:bg-slate-50")}>
                          <Lock size={11} />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <select value={c.visibility || ""} disabled={busy} onChange={(e) => setCell(t.id, kind, { visibility: e.target.value || null })}
                          aria-label={`${tr("oaVisibility")} ${t.name} ${kind}`}
                          className="min-w-[110px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[12px] text-slate-700 outline-none focus:border-violet-400 disabled:opacity-60">
                          <option value="">{tr("oaInherit")}</option>
                          {VIS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
                        </select>
                        <button type="button" onClick={() => toggleLock(t.id, kind, "visibility")} disabled={busy}
                          title={locked(t.id, kind, "visibility") ? tr("oaUnlock") : tr("oaLock")}
                          aria-label={locked(t.id, kind, "visibility") ? tr("oaUnlock") : tr("oaLock")}
                          className={"flex h-7 w-7 shrink-0 items-center justify-center rounded border " + (locked(t.id, kind, "visibility") ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-400 hover:bg-slate-50")}>
                          <Lock size={11} />
                        </button>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/60 px-4 py-2.5">
        <span className="text-[11.5px] text-slate-400">{tr("oaTeamPoliciesHint")}</span>
        <div className="flex items-center gap-3">
          {dirty && <span className="text-[12px] text-amber-700">{tr("oaUnsaved")}</span>}
          <button onClick={save} disabled={busy || !dirty} className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-[12.5px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{tr("oaSaveChanges")}</button>
        </div>
      </div>
    </div>
  );
}

function OaFolders({ state, act, busy }) {
  const [mode, setMode] = useState(state.settings.folderMode);
  const [folders, setFolders] = useState(() => state.settings.folders.map((f) => ({ ...f })));
  useEffect(() => { setMode(state.settings.folderMode); setFolders(state.settings.folders.map((f) => ({ ...f }))); }, [state.settings.folderMode, state.settings.folders]);
  const teams = state.settings.teams;
  const dirty = mode !== state.settings.folderMode || JSON.stringify(folders) !== JSON.stringify(state.settings.folders);
  const update = (i, patch) => setFolders((fs) => fs.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const save = () => act({ action: "saveFolders", folderMode: mode, folders: folders.filter((f) => f.name.trim()).map((f) => ({ id: f.id, name: f.name.trim(), teams: f.teams })) });
  const MODES = [["ai", tr("oaModeAi"), tr("oaModeAiDesc"), Sparkles], ["manual", tr("oaModeManual"), tr("oaModeManualDesc"), FolderLock]];
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-2 text-sm font-bold text-slate-800">{tr("oaFolderMode")}</div>
        <div role="radiogroup" aria-label={tr("oaFolderMode")} className="grid gap-2 sm:grid-cols-2">
          {MODES.map(([k, title, desc, Icon]) => (
            <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)}
              className={"flex items-start gap-3 rounded-xl border p-4 text-left transition " + (mode === k ? "border-violet-400 bg-violet-50/60" : "border-slate-200 bg-white hover:border-slate-300")}>
              <Icon size={18} className={"mt-0.5 shrink-0 " + (mode === k ? "text-violet-600" : "text-slate-400")} />
              <span><span className="block text-sm font-semibold text-slate-800">{title}</span><span className="mt-0.5 block text-[12.5px] leading-relaxed text-slate-500">{desc}</span></span>
            </button>
          ))}
        </div>
      </div>
      {mode === "manual" && (
        <div className="space-y-2">
          {!teams.length && <p className="rounded-lg bg-amber-50 px-3 py-2 text-[12.5px] text-amber-800">{tr("oaNeedTeams")}</p>}
          {!folders.length && <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-center text-[13px] text-slate-500">{tr("oaNoFoldersYet")}</p>}
          {folders.map((f, i) => (
            <div key={f.id || "new" + i} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2">
                <Folder size={16} className="shrink-0 text-violet-500" />
                <input value={f.name} onChange={(e) => update(i, { name: e.target.value })} placeholder={tr("oaFolderName")} aria-label={tr("oaFolderName")} maxLength={60}
                  className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-[13.5px] font-semibold text-slate-800 outline-none focus:border-violet-400" />
                <button onClick={() => setFolders((fs) => fs.filter((_, j) => j !== i))} title={tr("oaDeleteFolder")} aria-label={tr("oaDeleteFolder")} className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 size={15} /></button>
              </div>
              {teams.length > 0 && (
                <div className="mt-3">
                  <div className="mb-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-slate-400">{tr("oaFolderTeams")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {teams.map((t) => {
                      const on = (f.teams || []).includes(t.id);
                      return (
                        <button key={t.id} aria-pressed={on} onClick={() => update(i, { teams: on ? f.teams.filter((x) => x !== t.id) : [...(f.teams || []), t.id] })}
                          className={"flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-medium transition " + (on ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600 hover:bg-slate-50")}>
                          {on && <Check size={11} />}{t.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ))}
          <button onClick={() => setFolders((fs) => [...fs, { name: "", teams: [] }])} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><FolderPlus size={14} /> {tr("oaNewFolder")}</button>
        </div>
      )}
      <div className="flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
        {dirty && <span className="text-[12px] text-amber-700">{tr("oaUnsaved")}</span>}
        <button onClick={save} disabled={busy || !dirty} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{tr("oaSaveChanges")}</button>
      </div>
    </div>
  );
}

function OaMeetings({ state, onOpen }) {
  const [person, setPerson] = useState("");
  const [folder, setFolder] = useState("");
  const [data, setData] = useState(null);
  const [tick, setTick] = useState(0);
  const manual = state.settings.folderMode === "manual";
  const folderList = state.settings.folders.map(({ id, name }) => ({ id, name }));
  useEffect(() => {
    let ok = true;
    setData(null);
    const q = new URLSearchParams();
    if (person) q.set("user", person);
    if (folder) q.set("folder", folder);
    fetch("/api/org-meetings?" + q, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { meetings: [] })).then((d) => ok && setData(d)).catch(() => ok && setData({ meetings: [] }));
    return () => { ok = false; };
  }, [person, folder, tick]);
  const changeFolder = async (m, folderId) => {
    try {
      const r = await fetch("/api/meeting-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: m.id, folderId: folderId || null }) });
      toast(r.ok ? tr("oaFolderChanged") : tr("oaErrGeneric"));
    } catch (e) { toast(tr("oaErrGeneric")); }
    setTick((t) => t + 1);
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <select value={person} onChange={(e) => setPerson(e.target.value)} aria-label={tr("oaColOwner")} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-700 outline-none focus:border-violet-400">
          <option value="">{tr("oaAllPeople")}</option>
          {state.members.filter((m) => m.id).map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
        </select>
        {manual && (
          <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label={tr("oaColFolder")} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-700 outline-none focus:border-violet-400">
            <option value="">{tr("allFoldersOpt")}</option>
            {folderList.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        )}
      </div>
      {!data && <div className="flex justify-center py-10"><Loader2 size={20} className="animate-spin text-violet-500" /></div>}
      {data && !data.meetings.length && <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-[13px] text-slate-500">{tr("oaNoMeetings")}</p>}
      {data && <OrgMeetingsTable rows={data.meetings} onOpen={onOpen} folderOptions={manual ? folderList : null} onFolderChange={manual ? changeFolder : null} />}
    </div>
  );
}

function OaPolicies({ state, act, busy }) {
  const s = state.settings;
  const domains = (state.org.domains || []).map((d) => "@" + d).join(", ");
  // The shared drive is connected by OctoMeet; the company admin only switches the copy and the sharing.
  const pick = (d) => ({ enabled: !!d?.enabled, shareAttendees: !!d?.shareAttendees });
  const [drive, setDrive] = useState(() => pick(s.driveExport));
  useEffect(() => { setDrive(pick(s.driveExport)); }, [s.driveExport]);
  const driveDirty = JSON.stringify(drive) !== JSON.stringify(pick(s.driveExport));
  const driveSet = !!s.driveExport?.sharedDriveId;
  return (
    <div className="space-y-3">
      <ToggleRow title={tr("oaDownloads")} desc={tr("oaDownloadsDesc")} on={!!s.downloadsDefault} onChange={(v) => act({ action: "savePolicies", downloadsDefault: v })} />
      <ToggleRow title={tr("oaExternal")} desc={tf("oaExternalDesc", { domains })} on={!!s.externalSharing} onChange={(v) => act({ action: "savePolicies", externalSharing: v })} />
      <ToggleRow title={tr("oaPublicLinks")} desc={tr("oaPublicLinksDesc")} on={s.allowPublicLinks !== false} onChange={(v) => act({ action: "savePolicies", allowPublicLinks: v })} />
      <ToggleRow title={tr("oaAutoJoin")} desc={tf("oaAutoJoinDesc", { domains })} on={s.autoJoinByDomain !== false} onChange={(v) => act({ action: "savePolicies", autoJoinByDomain: v })} />
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-800">{tr("oaDefaultLink")}</div>
            <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{tr("oaDefaultLinkDesc")}</p>
          </div>
          <select value={s.defaultLinkLevel || "restricted"} disabled={busy}
            onChange={(e) => act({ action: "savePolicies", defaultLinkLevel: e.target.value }, tr("oaSaved"))}
            className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] text-slate-700 outline-none focus:border-violet-400 disabled:opacity-60">
            <option value="restricted">{tr("oaDefaultLinkRestricted")}</option>
            <option value="org">{tr("oaDefaultLinkOrg")}</option>
            <option value="public" disabled={s.allowPublicLinks === false}>{tr("oaDefaultLinkPublic")}</option>
          </select>
        </div>
      </div>
      <CaptureModeCard mode={s.captureMode || "bot"} waitMin={s.hybridWaitMin || 2} disabled={busy}
        onChange={(v) => act({ action: "savePolicies", captureMode: v }, tr("captureSaved"))}
        onWait={(n) => act({ action: "savePolicies", hybridWaitMin: n }, tr("captureSaved"))} />
      {state.driveAvailable && (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-sm font-semibold text-slate-800">{tr("orgDrive")}</div>
          <p className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{tr("orgDriveDesc")}</p>
          <div className="mt-3 space-y-3">
            <div>
              <div className="mb-1 text-[12.5px] font-medium text-slate-600">{tr("orgDriveId")}</div>
              {driveSet
                ? <div className="truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[12.5px] text-slate-600">{s.driveExport.sharedDriveId}</div>
                : <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-[12.5px] text-slate-500">{tr("orgDriveNotSet")}</p>}
              {driveSet && <p className="mt-1 text-[12px] text-slate-400">{tr("orgDriveManaged")}</p>}
            </div>
            <label className="flex items-center justify-between gap-4 text-[13px] text-slate-700">{tr("orgDriveEnabled")}<Toggle on={!!drive.enabled} onChange={(v) => driveSet && setDrive((d) => ({ ...d, enabled: v }))} /></label>
            <label className="flex items-center justify-between gap-4 text-[13px] text-slate-700">{tr("orgDriveAttendees")}<Toggle on={!!drive.shareAttendees} onChange={(v) => setDrive((d) => ({ ...d, shareAttendees: v }))} /></label>
            <div className="flex justify-end">
              <button onClick={() => act({ action: "savePolicies", driveExport: drive }, tr("orgDriveSaved"))} disabled={busy || !driveDirty} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-50">{tr("orgDriveSave")}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// A company meeting opened from Administración or a company folder: read-only for anyone but its owner.
function OrgMeetingView({ id, user, onBack }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let ok = true;
    setData(null); setErr(false);
    fetch("/api/org-meetings?id=" + encodeURIComponent(id), { cache: "no-store" })
      .then(async (r) => { if (!r.ok) throw new Error("unavailable"); const d = await r.json(); if (ok) setData(d); })
      .catch(() => ok && setErr(true));
    return () => { ok = false; };
  }, [id]);
  if (err) return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 text-[13px] text-slate-500">
      <p>{tr("oaMeetingUnavailable")}</p>
      <button onClick={onBack} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50"><ArrowLeft size={14} /> {tr("oaBack")}</button>
    </div>
  );
  if (!data) return <div className="flex flex-1 items-center justify-center"><Loader2 size={22} className="animate-spin text-violet-500" /></div>;
  const m = adaptReal(data.meeting);
  return <MeetingDetail meeting={m} meetings={[m]} shared role="Viewer" shareTok={null} onBack={onBack} onUpdate={() => {}} user={user}
    canDownload={!!data.canDownload} companyView={{ ownerName: data.owner?.name || data.owner?.email || "", access: data.access }} />;
}

// Company folders (manual folder mode): every meeting filed in the folder that this person may read.
function OrgFolderView({ folder, onBack, onOpen }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let ok = true;
    setData(null);
    fetch("/api/org-meetings?folder=" + encodeURIComponent(folder.id), { cache: "no-store" }).then((r) => (r.ok ? r.json() : { meetings: [] })).then((d) => ok && setData(d)).catch(() => ok && setData({ meetings: [] }));
    return () => { ok = false; };
  }, [folder.id]);
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
        <button onClick={onBack} className="flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={16} /> {tr("folders")}</button>
        <span className="text-slate-300">/</span>
        <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800"><Folder size={15} className="text-violet-500" /> {folder.name}</span>
      </div>
      <div className="mx-auto max-w-5xl px-6 py-6">
        {!data && <div className="flex justify-center py-10"><Loader2 size={20} className="animate-spin text-violet-500" /></div>}
        {data && !data.meetings.length && <p className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-8 text-center text-[13px] text-slate-500">{tr("orgFolderEmpty")}</p>}
        {data && <OrgMeetingsTable rows={data.meetings} onOpen={onOpen} />}
      </div>
    </div>
  );
}

/* ============================ SIDEBAR ============================== */
// OctoMeet brand mark: purple gradient square, white octopus (head + plus + tentacles +
// camera nub) framed by white scan-corner brackets. Used everywhere (sidebar, badges,
// score chip, favicon) so the brand is consistent.
function OctoLogo({ size = 28 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs><linearGradient id="octoLogo" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stopColor="#A855F7" /><stop offset="100%" stopColor="#7C3AED" /></linearGradient></defs>
      <rect x="0" y="0" width="64" height="64" rx="15" fill="url(#octoLogo)" />
      {/* scan-frame corner brackets */}
      <g fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round">
        <path d="M15 23 V18 Q15 15 18 15 H23" />
        <path d="M41 15 H46 Q49 15 49 18 V23" />
        <path d="M15 41 V46 Q15 49 18 49 H23" />
        <path d="M41 49 H46 Q49 49 49 46 V41" />
      </g>
      {/* octopus (white) + camera nub + purple plus, centered inside the frame */}
      <g transform="translate(13 17) scale(0.52)">
        <path d="M44 19 L58 12 Q61 10.5 61 14.5 V37.5 Q61 41.5 58 40 L44 33 Z" fill="#fff" />
        <path d="M10 27 C10 16 19 8 28 8 C37 8 46 16 46 27 L46 40 Q43.5 46 41 46 Q38.5 46 36.5 40 Q34 46 32 46 Q29.5 46 27.5 40 Q25 46 23 46 Q20.5 46 18.5 40 Q16 46 14 46 Q11 46 10 40 Z" fill="#fff" />
        <rect x="25" y="16" width="6" height="20" rx="3" fill="url(#octoLogo)" />
        <rect x="18" y="23" width="20" height="6" rx="3" fill="url(#octoLogo)" />
      </g>
    </svg>
  );
}
/* ===================== COMPANY BRANDING (white-label) ===================== */
const orgLogoUrl = (org) => (org && org.logoVersion ? "/api/org?logo=" + encodeURIComponent(org.id) + "&v=" + org.logoVersion : null);
function BrandMark({ org, size = 32, src }) {
  const url = src !== undefined ? src : orgLogoUrl(org);
  if (!org) return <OctoLogo size={size} />;
  if (url) return <img src={url} alt={org.name} className="shrink-0 rounded-lg bg-white object-contain p-0.5" style={{ width: size, height: size }} />;
  return <span className="flex shrink-0 items-center justify-center rounded-lg bg-violet-600 font-bold text-white" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>{initialsOf(org.name)}</span>;
}
// Downscale an uploaded logo to <= 256 px so it stays far below the 256 KB server cap.
function shrinkLogo(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file), img = new Image();
    img.onload = () => {
      try {
        const k = Math.min(1, 256 / Math.max(img.width, img.height));
        const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        let out = c.toDataURL("image/png");
        if (out.length > 300000) out = c.toDataURL("image/webp", 0.9);
        URL.revokeObjectURL(url); resolve(out);
      } catch (e) { reject(e); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("bad image")); };
    img.src = url;
  });
}
async function saveOrg(patch) {
  const r = await fetch("/api/org", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || "save failed");
  return d.org;
}
function MeetJoinPreview({ name }) {
  const n = (name || "").trim() || "Notetaker";
  return (
    <div className="rounded-xl bg-slate-900 p-3 text-white">
      <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">{tr("orgPreview")} · Google Meet</div>
      <div className="flex items-end gap-3">
        <div className="relative flex h-24 flex-1 items-center justify-center rounded-lg bg-slate-700">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-violet-500 text-lg font-bold">{n.charAt(0).toUpperCase()}</span>
          <span className="absolute bottom-1.5 left-2 max-w-[90%] truncate text-[12px] font-medium">{n}</span>
        </div>
        <div className="w-40 rounded-lg bg-slate-800 p-2 text-[11px] text-slate-300"><b className="text-white">{n}</b> {tr("orgJoinedMeeting")}</div>
      </div>
    </div>
  );
}
function OrgLogoPicker({ org, preview, onPick, onRemove, err }) {
  const ref = useRef(null);
  return (
    <div>
      <div className="flex items-center gap-4">
        <div className="flex h-20 w-20 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50">
          <BrandMark org={org} size={56} src={preview} />
        </div>
        <div className="flex flex-col gap-2">
          <input ref={ref} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={onPick} />
          <button type="button" onClick={() => ref.current && ref.current.click()} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-semibold text-slate-700 hover:bg-slate-50"><ImagePlus size={14} className="mr-1.5 inline" />{preview ? tr("orgChangeLogo") : tr("orgUploadLogo")}</button>
          {preview && <button type="button" onClick={onRemove} className="text-left text-[12px] text-slate-400 hover:text-rose-600">{tr("orgRemoveLogo")}</button>}
        </div>
      </div>
      {err && <p className="mt-2 text-[12px] text-rose-600">{err}</p>}
    </div>
  );
}
function useOrgBrandingDraft(org) {
  const [name, setName] = useState(org.botName || "");
  const [logo, setLogo] = useState(undefined); // undefined = unchanged, null = removed, string = new data URL
  const [preview, setPreview] = useState(orgLogoUrl(org));
  const [err, setErr] = useState("");
  const onPick = async (e) => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { setErr(tr("orgLogoType")); return; }
    try { const d = await shrinkLogo(f); setLogo(d); setPreview(d); setErr(""); } catch (x) { setErr(tr("orgLogoType")); }
  };
  const onRemove = () => { setLogo(null); setPreview(null); };
  const patch = (complete) => { const p = { botName: name, complete }; if (logo !== undefined) p.logo = logo; return p; };
  return { name, setName, preview, err, setErr, onPick, onRemove, patch };
}
// First thing a company admin sees: name the assistant, then the logo.
function OrgOnboarding({ org, onDone }) {
  const d = useOrgBrandingDraft(org);
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const finish = async () => {
    setBusy(true);
    try { const o = await saveOrg(d.patch(true)); toast(tr("orgSaved")); onDone(o); } catch (e) { d.setErr(tr("orgSaveError")); setBusy(false); }
  };
  const nameOk = d.name.trim().length >= 2;
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={tf("orgWelcome", { org: org.name })}>
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
        <div className="flex items-center gap-3">
          <BrandMark org={org} size={40} src={d.preview} />
          <div><h2 className="text-lg font-bold text-slate-900">{tf("orgWelcome", { org: org.name })}</h2><p className="text-[13px] text-slate-500">{tr("orgSetupIntro")}</p></div>
          <span className="ml-auto text-[12px] text-slate-400">{step}/2</span>
        </div>
        {step === 1 ? (
          <div className="mt-6">
            <label htmlFor="org-bot-name" className="text-[15px] font-semibold text-slate-900">{tr("orgStepName")}</label>
            <p className="mb-3 text-[13px] text-slate-500">{tr("orgStepNameDesc")}</p>
            <input id="org-bot-name" autoFocus value={d.name} maxLength={60} onChange={(e) => d.setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && nameOk) setStep(2); }}
              className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-[15px] outline-none focus:border-violet-400" />
            <div className="mt-4"><MeetJoinPreview name={d.name} /></div>
            <div className="mt-6 flex justify-end"><button type="button" disabled={!nameOk} onClick={() => setStep(2)} className="rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50">{tr("orgNext")}</button></div>
          </div>
        ) : (
          <div className="mt-6">
            <div className="text-[15px] font-semibold text-slate-900">{tr("orgStepLogo")}</div>
            <p className="mb-4 text-[13px] text-slate-500">{tf("orgStepLogoDesc", { org: org.name })}</p>
            <OrgLogoPicker org={org} preview={d.preview} onPick={d.onPick} onRemove={d.onRemove} err={d.err} />
            <div className="mt-6 flex items-center gap-2">
              <button type="button" onClick={() => setStep(1)} className="rounded-lg px-3 py-2 text-[13px] font-medium text-slate-500 hover:bg-slate-50">{tr("orgBack")}</button>
              <button type="button" disabled={busy} onClick={finish} className="ml-auto rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{busy ? <Loader2 size={15} className="mr-1 inline animate-spin" /> : null}{d.preview ? tr("orgFinish") : tr("orgSkip")}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
// Company admins: this month's recording hours against the company pool (none when no pool).
const fmtHours = (h) => (Number(h) || 0).toLocaleString(LOC(), { maximumFractionDigits: 1 });
// Recording download through the app's media route: download=1 makes R2 answer "Save as" (signed file name).
const videoDownloadUrl = (src) => (typeof src === "string" && src.startsWith("/api/media/access?") ? src + "&download=1" : src);
const fmtExpiry = (iso) => { try { return new Date(iso).toLocaleString(LOC(), { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); } catch (e) { return iso; } };
// The company's Google Drive copy of the recording (drive-export); Drive itself checks who may open it.
const DriveLink = ({ href }) => <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline"><Folder size={13} /> {tr("openInDrive")}</a>;
function OrgUsageMeter({ usage }) {
  if (!usage) return null;
  const pct = Math.min(100, Math.max(0, usage.pct || 0));
  const tone = usage.pct >= 100 ? "bg-rose-500" : usage.pct >= 80 ? "bg-amber-500" : "bg-violet-600";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm font-semibold text-slate-800">{tr("orgUsageTitle")}</div>
        <div className="text-sm font-semibold tabular-nums text-slate-900">{tf("orgUsageOf", { used: fmtHours(usage.usedHours), pool: fmtHours(usage.poolHours) })}</div>
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label={tr("orgUsageTitle")} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
        <div className={"h-full rounded-full " + tone} style={{ width: pct + "%" }} />
      </div>
      <p className="mt-3 text-[12px] leading-relaxed text-slate-500">{tf("orgUsageMeetings", { n: usage.meetings })} {usage.overagePolicy === "block" ? tr("orgUsageOverBlock") : tr("orgUsageOverAllow")} {tr("orgUsageRenews")}</p>
    </div>
  );
}
function OrgBrandingSettings({ org, onSaved }) {
  const d = useOrgBrandingDraft(org);
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState(null);
  useEffect(() => {
    let on = true;
    if (org.role === "admin") fetch("/api/org", { cache: "no-store" }).then((r) => (r.ok ? r.json() : {})).then((x) => { if (on) setUsage(x.usage || null); }).catch(() => {});
    return () => { on = false; };
  }, [org.role]);
  const save = async () => {
    setBusy(true);
    try { const o = await saveOrg(d.patch(true)); toast(tr("orgSaved")); onSaved(o); } catch (e) { d.setErr(tr("orgSaveError")); }
    setBusy(false);
  };
  return (
    <>
      <SecHead icon={Users} title={tr("orgBranding")} desc={tf("orgBrandingDesc", { org: org.name })} />
      <OrgUsageMeter usage={usage} />
      <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
        <div>
          <label htmlFor="org-bot-name-s" className="text-sm font-semibold text-slate-800">{tr("orgStepName")}</label>
          <input id="org-bot-name-s" value={d.name} maxLength={60} onChange={(e) => d.setName(e.target.value)} className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400" />
        </div>
        <MeetJoinPreview name={d.name} />
        <div><div className="mb-2 text-sm font-semibold text-slate-800">{tr("orgStepLogo")}</div><OrgLogoPicker org={org} preview={d.preview} onPick={d.onPick} onRemove={d.onRemove} err={d.err} /></div>
        <div className="flex justify-end"><button type="button" disabled={busy || d.name.trim().length < 2} onClick={save} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{tr("orgSave")}</button></div>
      </div>
    </>
  );
}
// Internal admins: copy of every recording to the company's Google Shared Drive (api/lib/drive-export.js).
function OrgDriveEditor({ org, onSaved }) {
  const cur = org.drive_export || {};
  const [f, setF] = useState({ enabled: !!cur.enabled, sharedDriveId: cur.sharedDriveId || "", shareAttendees: !!cur.shareAttendees });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/orgs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "drive", orgId: org.id, ...f }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error === "invalid_drive" ? tr("orgDriveInvalid") : d.error || "error");
      toast(tr("orgDriveSaved")); onSaved();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const id = `org-${org.id}-drive`;
  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-4">
      <div className="text-[13px] font-semibold text-slate-700">{tr("orgDrive")}</div>
      <p className="mb-3 text-[12px] text-slate-500">{tr("orgDriveDesc")}</p>
      <label className="mb-2 flex items-center gap-2 text-[13px] text-slate-700"><input type="checkbox" checked={f.enabled} onChange={(e) => setF((x) => ({ ...x, enabled: e.target.checked }))} /> {tr("orgDriveEnabled")}</label>
      <label htmlFor={id} className="block text-[12px] font-semibold text-slate-600">{tr("orgDriveId")}
        <input id={id} value={f.sharedDriveId} onChange={(e) => setF((x) => ({ ...x, sharedDriveId: e.target.value }))} placeholder="https://drive.google.com/drive/folders/..." className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-violet-400" /></label>
      <label className="mt-2 flex items-center gap-2 text-[13px] text-slate-700"><input type="checkbox" checked={f.shareAttendees} onChange={(e) => setF((x) => ({ ...x, shareAttendees: e.target.checked }))} /> {tr("orgDriveAttendees")}</label>
      {err && <p className="mt-2 text-[12px] text-rose-600">{err}</p>}
      <div className="mt-3 flex justify-end"><button type="button" disabled={busy || (f.enabled && !f.sharedDriveId.trim())} onClick={save} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{busy ? <Loader2 size={14} className="mr-1 inline animate-spin" /> : null}{tr("orgDriveSave")}</button></div>
    </div>
  );
}
// Internal admins only: create and list company accounts.
// Internal admins: a company's contract terms (hour pool, extra hours this month, overage, members' plan).
function OrgTermsEditor({ org, onSaved }) {
  const thisMonth = new Date().toISOString().slice(0, 7);
  const [f, setF] = useState({
    hoursPool: org.hours_pool ?? "", extraHours: org.extra_hours_month === thisMonth && org.extra_hours ? org.extra_hours : "",
    overagePolicy: org.overage_policy || "allow", memberPlan: org.member_plan || "",
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/orgs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        action: "terms", orgId: org.id, hoursPool: f.hoursPool === "" ? null : Number(f.hoursPool), extraHours: f.extraHours === "" ? 0 : Number(f.extraHours),
        overagePolicy: f.overagePolicy, memberPlan: f.memberPlan || null,
      }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "error");
      toast(tr("orgTermsSaved")); onSaved();
    } catch (e) { setErr(e.message); setBusy(false); }
  };
  const id = (k) => `org-${org.id}-${k}`;
  const box = "mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-violet-400";
  return (
    <div className="mt-3 rounded-lg bg-slate-50 p-4">
      <div className="mb-3 text-[13px] font-semibold text-slate-700">{tr("orgTerms")}</div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label htmlFor={id("pool")} className="block text-[12px] font-semibold text-slate-600">{tr("orgHoursPool")}
          <input id={id("pool")} type="number" min="1" step="1" inputMode="numeric" value={f.hoursPool} onChange={set("hoursPool")} placeholder="1200" className={box} /></label>
        <label htmlFor={id("extra")} className="block text-[12px] font-semibold text-slate-600">{tr("orgExtraHours")}
          <input id={id("extra")} type="number" min="0" step="100" inputMode="numeric" value={f.extraHours} onChange={set("extraHours")} placeholder="0" className={box} /></label>
        <label htmlFor={id("over")} className="block text-[12px] font-semibold text-slate-600">{tr("orgOverage")}
          <select id={id("over")} value={f.overagePolicy} onChange={set("overagePolicy")} className={box}>
            <option value="allow">{tr("orgOverageAllow")}</option><option value="block">{tr("orgOverageBlock")}</option>
          </select></label>
        <label htmlFor={id("plan")} className="block text-[12px] font-semibold text-slate-600">{tr("orgMemberPlan")}
          <select id={id("plan")} value={f.memberPlan} onChange={set("memberPlan")} className={box}>
            <option value="">{tr("orgMemberPlanNone")}</option>
            {["starter", "pro", "business", "enterprise"].map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}
          </select></label>
      </div>
      {err && <p className="mt-2 text-[12px] text-rose-600">{err}</p>}
      <div className="mt-3 flex justify-end"><button type="button" disabled={busy} onClick={save} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{busy ? <Loader2 size={14} className="mr-1 inline animate-spin" /> : null}{tr("orgTermsSave")}</button></div>
    </div>
  );
}
// Pilot access (internal admins): who may sign in, by email or whole domain, and each tester's plan.
function TesterAccessPanel() {
  const [entries, setEntries] = useState(null);
  const [form, setForm] = useState({ entry: "", plan: "free", note: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = () => fetch("/api/admin/access", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { entries: [] })).then((d) => setEntries(d.entries || [])).catch(() => setEntries([]));
  useEffect(() => { load(); }, []);
  const post = async (payload) => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error === "invalid_entry" ? tr("accessInvalidEntry") : d.error || "error");
      await load();
      return d;
    } catch (e) { setErr(e.message); return null; } finally { setBusy(false); }
  };
  const add = async () => { if (await post({ action: "add", ...form })) { toast(tr("accessAdded")); setForm({ entry: "", plan: "free", note: "" }); } };
  const remove = async (e) => { if (window.confirm(tf("accessRemoveConfirm", { entry: e.entry }))) await post({ action: "remove", entry: e.entry }); };
  const planSelect = (value, onChange, label) => (
    <select aria-label={label} value={value} onChange={(ev) => onChange(ev.target.value)} disabled={busy} className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm outline-none focus:border-violet-400">
      <option value="free">{tr("accessPlanFree")}</option>
      <option value="pro">{tr("accessPlanPro")}</option>
    </select>
  );
  return (
    <>
      <SecHead icon={KeyRound} title={tr("accessTitle")} desc={tr("accessDesc")} />
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <label className="block"><span className="text-[13px] font-semibold text-slate-700">{tr("accessEntry")}</span>
            <input value={form.entry} onChange={(e) => setForm((f) => ({ ...f, entry: e.target.value }))} placeholder={tr("accessEntryHint")} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /></label>
          <label className="block"><span className="text-[13px] font-semibold text-slate-700">{tr("accessPlan")}</span>
            <div className="mt-1">{planSelect(form.plan, (plan) => setForm((f) => ({ ...f, plan })), tr("accessPlan"))}</div></label>
        </div>
        <label className="block"><span className="text-[13px] font-semibold text-slate-700">{tr("accessNote")}</span>
          <input value={form.note} maxLength={120} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder={tr("accessNoteHint")} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /></label>
        {err && <p role="alert" className="text-[12px] text-rose-600">{err}</p>}
        <div className="flex justify-end"><button type="button" disabled={busy || !form.entry.trim()} onClick={add} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{tr("accessAdd")}</button></div>
      </div>
      <div className="mb-8 rounded-xl border border-slate-200 bg-white">
        {entries === null ? <p className="p-4 text-[13px] text-slate-400"><Loader2 size={14} className="mr-1 inline animate-spin" /></p>
          : !entries.length ? <p className="p-4 text-[13px] text-slate-400">{tr("accessNone")}</p>
          : entries.map((e) => {
            const domain = e.entry.startsWith("@");
            return (
              <div key={e.entry} className="flex flex-wrap items-center gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-slate-800">{e.entry}</div>
                  <div className="truncate text-[12px] text-slate-400">
                    {domain ? tr("accessWholeDomain") : e.user ? tf("accessSignedIn", { name: e.user.name || e.user.email }) : tr("accessNotYet")}
                    {e.note ? " · " + e.note : ""}
                  </div>
                </div>
                {planSelect(e.plan, (plan) => post({ action: "plan", entry: e.entry, plan }), tf("accessPlanFor", { entry: e.entry }))}
                <button type="button" disabled={busy} onClick={() => remove(e)} aria-label={tf("accessRemoveFor", { entry: e.entry })} title={tr("accessRemove")} className="rounded-lg p-2 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-60"><Trash2 size={15} /></button>
              </div>
            );
          })}
      </div>
    </>
  );
}
function OrgAdminPanel() {
  const [orgs, setOrgs] = useState(null);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ name: "", domains: "", adminEmails: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const load = () => fetch("/api/admin/orgs", { cache: "no-store" }).then((r) => (r.ok ? r.json() : { orgs: [] })).then((d) => setOrgs(d.orgs || [])).catch(() => setOrgs([]));
  useEffect(() => { load(); }, []);
  const create = async () => {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/admin/orgs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "error");
      toast(tr("orgCreated")); setForm({ name: "", domains: "", adminEmails: "" }); load();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const field = (k, label, hint) => (
    <label className="block"><span className="text-[13px] font-semibold text-slate-700">{label}</span>
      <input value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} placeholder={hint} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /></label>
  );
  return (
    <>
      <SecHead icon={Users} title={tr("orgAdminTitle")} desc={tr("orgAdminDesc")} />
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
        {field("name", tr("orgName"), "Acme")}
        {field("domains", tr("orgDomains"), tr("orgDomainsHint"))}
        {field("adminEmails", tr("orgAdmins"), tr("orgAdminsHint"))}
        {err && <p className="text-[12px] text-rose-600">{err}</p>}
        <div className="flex justify-end"><button type="button" disabled={busy || !form.name.trim() || !form.domains.trim() || !form.adminEmails.trim()} onClick={create} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{tr("orgCreate")}</button></div>
      </div>
      <div className="rounded-xl border border-slate-200 bg-white">
        {orgs === null ? <p className="p-4 text-[13px] text-slate-400"><Loader2 size={14} className="mr-1 inline animate-spin" /></p>
          : !orgs.length ? <p className="p-4 text-[13px] text-slate-400">{tr("orgNone")}</p>
          : orgs.map((o) => (
            <div key={o.id} className="border-b border-slate-100 px-4 py-3 last:border-0">
              <div className="flex items-center gap-3">
                <BrandMark org={{ id: o.id, name: o.name, logoVersion: o.logo_version }} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-800">{o.name}</div>
                  <div className="truncate text-[12px] text-slate-400">{(o.domains || []).join(", ")} · {o.bot_name || "-"}</div>
                  <div className="text-[12px] tabular-nums text-slate-500">{o.usage ? `${tf("orgUsageOf", { used: fmtHours(o.usage.usedHours), pool: fmtHours(o.usage.poolHours) })} · ${o.usage.pct}%` : tr("orgNoPool")}</div>
                </div>
                <span className={"rounded-full px-2 py-0.5 text-[11px] font-semibold " + (o.setup_done ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800")}>{o.setup_done ? tr("orgSetupDone") : tr("orgSetupPending")}</span>
                <button type="button" onClick={() => setEditing(editing === o.id ? null : o.id)} aria-expanded={editing === o.id} className="rounded-lg px-2.5 py-1.5 text-[12px] font-semibold text-violet-700 hover:bg-violet-50">{tr("orgEditTerms")}</button>
              </div>
              {editing === o.id && <OrgTermsEditor org={o} onSaved={() => { setEditing(null); load(); }} />}
              {editing === o.id && <OrgDriveEditor org={o} onSaved={() => { setEditing(null); load(); }} />}
            </div>
          ))}
      </div>
    </>
  );
}

function MenuItem({ icon: Icon, label, onClick }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50">
      <Icon size={17} className="text-slate-500" /> {label}
    </button>
  );
}
function Sidebar({ view, setView, t, lang, setLang, openScheduling, user, pinned, setPinned }) {
  const uName = user?.name || user?.email || "You";
  const uEmail = user?.email || "";
  const uInit = initialsOf(uName);
  const [copied, setCopied] = useState(false);
  // `pinned` is lifted to the parent so <main> can shift its padding and never be overlapped.
  const [hovered, setHovered] = useState(false);  // mouse over → temporary expand (overlay preview)
  const [langOpen, setLangOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [durOpen, setDurOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  const [liveUrl, setLiveUrl] = useState("");
  const [liveBusy, setLiveBusy] = useState(false);
  // Collapsed by default; expands on hover or when pinned, and stays open while any popup is active.
  const collapsed = !(pinned || hovered || langOpen || menuOpen || durOpen || liveOpen);
  const copyLink = async () => {
    toast(tr("schedulingSoon")); // no real booking page yet: never copy a made-up link
  };
  const copyDur = async (d) => {
    setDurOpen(false); toast(tr("schedulingSoon"));
  };

  return (
    <aside onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
      className={"absolute inset-y-0 left-0 z-50 flex shrink-0 flex-col rai-sidebar text-slate-300 transition-all duration-200 " + (collapsed ? "w-[68px]" : "w-60 shadow-2xl shadow-black/40")}>
      {/* header */}
      <div className={"flex items-center px-3 pt-4 pb-3 " + (collapsed ? "justify-center" : "gap-2")}>
        <button onClick={() => setView("reports")} title="OctoMeet - all reports" className="flex h-8 w-8 shrink-0 items-center justify-center">
          <BrandMark org={user && user.org} size={32} />
        </button>
        {!collapsed && (user && user.org
          ? <span className="min-w-0 leading-tight"><span className="block truncate text-[15px] font-bold text-white">{user.org.name}</span><span className="block whitespace-nowrap text-[10px] text-slate-400">{tr("orgPoweredBy")}</span></span>
          : <span className="whitespace-nowrap text-[15px] font-bold text-white">OctoMeet AI</span>)}
        {!collapsed && (
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <LanguageSelector lang={lang} onChange={setLang} compact open={langOpen} onOpenChange={setLangOpen} />
            <button onClick={() => setPinned((v) => !v)} title={pinned ? "Unpin (auto-collapse)" : "Keep open"}><PanelRightClose size={16} className={"hover:text-white " + (pinned ? "text-violet-300" : "text-slate-400")} /></button>
          </div>
        )}
      </div>

      {/* enterprise */}
      <div className={"mx-3 mb-3 flex items-center rounded-lg px-1 " + (collapsed ? "justify-center" : "justify-between")}>
        {collapsed ? (
          <button onClick={() => setView("plan-billing")} title={t("enterprise")}><Rocket size={16} className="text-violet-300 hover:text-violet-200" /></button>
        ) : (
          <>
            <button onClick={() => setView("plan-billing")} className="flex items-center gap-1.5 text-xs font-semibold text-white hover:text-violet-200"><Rocket size={13} className="text-violet-300" /> {t("enterprise")}</button>
            <button onClick={() => setView("plan-billing")} className="text-[11px] font-semibold text-violet-300 hover:text-violet-200">{t("manage")}</button>
          </>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto px-2">
        {(user?.org?.isAdmin || user?.org?.role === "admin" ? [...NAV, { k: "org-admin", label: tr("orgAdmin"), icon: Building2 }] : NAV).map((n) => (
          <React.Fragment key={n.k}>
            {n.gap && <div className="my-2 border-t border-white/5" />}
            <button onClick={() => setView(n.k)} title={n.label || t(n.tkey)}
              className={"group mb-0.5 flex w-full items-center rounded-lg px-3 py-2 text-[13px] font-medium transition " +
                (collapsed ? "justify-center" : "gap-2.5") + " " +
                (view === n.k ? "bg-violet-600 text-white shadow" : "text-slate-300 hover:bg-white/5 hover:text-white")}>
              <n.icon size={16} className="shrink-0" />
              {!collapsed && <span className="flex-1 text-left">{n.label || t(n.tkey)}</span>}
              {!collapsed && n.plus && <FolderPlus size={14} className="text-slate-500 group-hover:text-slate-300" />}
            </button>
          </React.Fragment>
        ))}
      </nav>

      <div className="relative border-t border-white/5 px-3 py-3">
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
            <div className="absolute bottom-1 left-full z-50 ml-2 w-60 overflow-hidden rounded-2xl border border-slate-200 bg-white py-2 shadow-2xl">
              <MenuItem icon={SlidersHorizontal} label={tr("accountSettings")} onClick={() => { setView("account"); setMenuOpen(false); }} />
              <MenuItem icon={Rocket} label={tr("planBilling")} onClick={() => { setView("plan-billing"); setMenuOpen(false); }} />
              <MenuItem icon={Users} label={tr("addPeople2")} onClick={() => { setView("add-people"); setMenuOpen(false); }} />
              <div className="my-1 border-t border-slate-100" />
              <MenuItem icon={HelpCircle} label={tr("support")} onClick={() => { setView("support"); setMenuOpen(false); }} />
              <div className="my-1 border-t border-slate-100" />
              <MenuItem icon={LogOut} label={tr("logOut")} onClick={() => { setView("logout"); setMenuOpen(false); }} />
            </div>
          </>
        )}
        {collapsed ? (
          <div className="flex flex-col items-center gap-3">
            <button onClick={() => { setPinned(true); setLiveOpen(true); }} title={t("addToLive")} className="text-slate-300 hover:text-white"><PlusCircle size={18} /></button>
            <button onClick={copyLink} title={t("smartScheduler")} className={"flex h-8 w-8 items-center justify-center rounded-md text-white " + (copied ? "bg-emerald-500" : "bg-violet-600 hover:bg-violet-500")}>{copied ? <Check size={14} /> : <Link2 size={14} />}</button>
            <button onClick={() => setMenuOpen((v) => !v)} title="Account" className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full text-[11px] font-bold text-white" style={{ background: ownerColor(uInit) }}>{user?.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : uInit}</button>
          </div>
        ) : (
          <>
            {liveOpen ? (
              <input autoFocus value={liveUrl} disabled={liveBusy} aria-busy={liveBusy} onChange={(e) => setLiveUrl(e.target.value)}
                onKeyDown={async (e) => {
                  if (e.key === "Escape") { setLiveOpen(false); setLiveUrl(""); }
                  if (e.key === "Enter" && liveUrl.trim() && !liveBusy) {
                    let url;
                    try { url = parseMeetingUrl(liveUrl).url; }
                    catch (error) { toast(botStartError({ error: error.code })); return; }
                    setLiveBusy(true);
                    toast(CUR_LANG === "es" ? "Preparando OctoMeet para la reunión…" : "Preparing OctoMeet for the meeting…");
                    try {
                      const r = await fetch("/api/recall/start-bot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingUrl: url, botName: notetakerName() }) });
                      const d = await r.json();
                      if (!dispatchAccepted(r, d)) toast(botStartError(d));
                      else { setLiveOpen(false); setLiveUrl(""); toast(captureDispatchMessage(d, { lang: CUR_LANG })); }
                    } catch (er) { toast(botStartError({ error: "bot_backend_unavailable" })); }
                    finally { setLiveBusy(false); }
                  }
                }}
                placeholder={tr("pasteMeetingUrlPh")} className="mb-3 w-full rounded-md border border-violet-400 bg-white/5 px-3 py-2 text-[13px] text-white placeholder:text-slate-500 outline-none" />
            ) : (
              <button onClick={() => setLiveOpen(true)} className="mb-3 flex w-full items-center gap-2 rounded-md border border-white/10 px-3 py-2 text-[13px] font-medium text-slate-300 hover:bg-white/5 hover:text-white">
                <PlusCircle size={16} /> {t("addToLive")}
              </button>
            )}
            <div className="relative mb-3">
              <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                {t("smartScheduler")} <span className="text-slate-600">ⓘ</span>
              </div>
              <div className="flex gap-1.5">
                <button onClick={() => setDurOpen((v) => !v)} className={"flex flex-1 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-semibold text-white transition " + (copied ? "bg-emerald-500" : "bg-violet-600 hover:bg-violet-500")}>
                  {copied ? <><Check size={12} /> {t("copied")}</> : <><Link2 size={12} /> {t("copyLink")}</>}
                </button>
                <button onClick={openScheduling} className="rounded-md bg-white/10 px-2.5 py-1.5 text-[12px] font-medium text-slate-200 hover:bg-white/15">{t("manage")}</button>
              </div>
              {durOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setDurOpen(false)} />
                  <div className="absolute bottom-full left-0 z-50 mb-2 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-2xl">
                    {["Any duration", "15-minute", "30-minute", "60-minute", "90-minute"].map((d) => (
                      <button key={d} onClick={() => copyDur(d)} className="block w-full px-4 py-2.5 text-left text-sm text-slate-700 hover:bg-slate-50">{d}</button>
                    ))}
                  </div>
                </>
              )}
            </div>
            <button onClick={() => setMenuOpen((v) => !v)} className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left hover:bg-white/5">
              <div className="flex h-7 w-7 items-center justify-center overflow-hidden rounded-full text-[11px] font-bold text-white" style={{ background: ownerColor(uInit) }}>{user?.picture ? <img src={user.picture} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : uInit}</div>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[13px] font-medium text-white">{uName}</div>
                <div className="truncate text-[11px] text-slate-500">{uEmail}</div>
              </div>
              <ChevronRight size={16} className="ml-auto text-slate-500" />
            </button>
            <LegalLinks className="mt-2 text-slate-500" />
          </>
        )}
      </div>
    </aside>
  );
}

/* ============================ REPORTS LIST ========================= */
function FilterBtn({ label, icon: Icon, onClick }) {
  return (
    <button onClick={onClick || (() => toast(label + " filter - coming soon"))} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 transition hover:bg-slate-50">
      {Icon && <Icon size={14} className="text-slate-400" />}{label}<ChevronDown size={14} className="text-slate-400" />
    </button>
  );
}
// Working filter dropdown used in Reports.
function FilterDropdown({ label, icon: Icon, value, onChange, options, constrain = false }) {
  const [open, setOpen] = useState(false);
  const [menuOffset, setMenuOffset] = useState(0);
  const active = value && value !== "all";
  const cur = options.find((o) => o.value === value);
  return (
    <div className={"relative " + (constrain ? "min-w-0 max-w-full" : "")}>
      <button onClick={event => {
        if (constrain && !open) setMenuOffset(Math.min(0, window.innerWidth - 24 - event.currentTarget.getBoundingClientRect().left - Math.min(256, window.innerWidth - 48)));
        setOpen(value => !value);
      }} aria-expanded={open} className={"flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[13px] font-medium transition " + (constrain ? "min-h-11 max-w-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 " : "") + (active ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>
        {Icon && <Icon size={14} className={active ? "text-violet-500" : "text-slate-400"} />}<span className={constrain ? "min-w-0 truncate" : undefined}>{active ? cur?.label : label}</span><ChevronDown size={14} className={"shrink-0 " + (active ? "text-violet-400" : "text-slate-400")} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div style={constrain ? { left: menuOffset } : undefined} className={"absolute left-0 z-20 mt-1 max-h-72 min-w-[190px] overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg " + (constrain ? "w-64 max-w-[calc(100vw-3rem)]" : "")}>
            {options.map((o) => (
              <button key={o.value} onClick={() => { onChange(o.value); setOpen(false); }} className={"flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-slate-50 " + (constrain ? "min-h-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600 " : "") + (o.value === value ? "text-violet-700" : "text-slate-600")}>
                <span className="min-w-0"><span className={"block text-[13px] " + (o.value === value ? "font-semibold" : "")}>{o.label}</span>{o.sub && <span className="mt-0.5 block text-[11px] font-normal text-slate-400">{o.sub}</span>}</span>{o.value === value && <Check size={14} className="shrink-0 text-violet-600" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ---- Custom date-range calendar (Reports "Date" filter) ----------------------
const _pad2 = (n) => String(n).padStart(2, "0");
const toYmd = (y, m, d) => `${y}-${_pad2(m + 1)}-${_pad2(d)}`;
const parseYmd = (s) => { const [y, m, d] = String(s || "").split("-").map(Number); return new Date(y || 1970, (m || 1) - 1, d || 1); };
// Monday-first month grid, with greyed leading/trailing days from the adjacent months.
const monthCells = (year, month) => {
  const startDow = (new Date(year, month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevDays = new Date(year, month, 0).getDate();
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push({ day: prevDays - startDow + 1 + i, inMonth: false });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, inMonth: true, ymd: toYmd(year, month, d) });
  let t = 1; while (cells.length % 7 !== 0) cells.push({ day: t++, inMonth: false });
  return cells;
};
const weekdayLabels = () => [...Array(7)].map((_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(LOC(), { weekday: "short" })); // 2024-01-01 = Monday

function MonthGrid({ year, month, start, end, onPick, hideCaption }) {
  const cells = monthCells(year, month);
  const caption = new Date(year, month, 1).toLocaleDateString(LOC(), { month: "long", year: "numeric" });
  const hasRange = start && end && end !== start;
  return (
    <div className="w-full">
      {!hideCaption && <div className="mb-2 text-[13px] font-semibold text-slate-500">{caption}</div>}
      <div className="grid grid-cols-7">
        {weekdayLabels().map((w, i) => <div key={"w" + i} className="flex h-6 items-center justify-center text-[10px] font-medium text-slate-400">{w}</div>)}
        {cells.map((c, i) => {
          const isStart = !!c.ymd && c.ymd === start, isEnd = !!c.ymd && c.ymd === end;
          const endpoint = isStart || isEnd;
          const between = hasRange && c.ymd && c.ymd > start && c.ymd < end;
          const band = hasRange && (between || endpoint);
          const isToday = c.ymd === REF_TODAY;
          return (
            <div key={i} className={"flex h-8 items-center justify-center " + (band ? "bg-violet-100 " : "") + (band && isStart ? "rounded-l-full " : "") + (band && isEnd ? "rounded-r-full " : "")}>
              {c.inMonth ? (
                <button onClick={() => onPick(c.ymd)} className={"flex h-8 w-8 items-center justify-center rounded-full text-[12px] transition " + (endpoint ? "bg-violet-600 font-semibold text-white" : "text-slate-700 hover:bg-violet-50") + (isToday && !endpoint ? " font-semibold text-violet-600 underline underline-offset-2" : "")}>{c.day}</button>
              ) : (
                <span className="flex h-8 w-8 items-center justify-center text-[12px] text-slate-300">{c.day}</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Reports date filter: the standard buckets PLUS a "Custom" entry that opens a two-month range
// calendar (click one day = that day; click two = the range, with every day in between shown).
function DateFilterDropdown({ label, value, range, onChange, options }) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => { const d = (range && range.start) ? parseYmd(range.start) : new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [start, setStart] = useState((range && range.start) || null);
  const [end, setEnd] = useState((range && range.end) || null);
  const active = value && value !== "all";
  const cur = options.find((o) => o.value === value);
  const rangeLabel = (range && range.start) ? (range.end && range.end !== range.start ? `${fmtDateShort(range.start)} - ${fmtDateShort(range.end)}` : fmtDateShort(range.start)) : tr("dateCustom");
  const btnLabel = value === "custom" ? rangeLabel : (active ? cur?.label : label);
  const headLabel = value === "custom" ? rangeLabel : (cur?.label || label);
  const close = () => setOpen(false);
  const openMenu = () => { const d = (range && range.start) ? parseYmd(range.start) : new Date(); setView({ y: d.getFullYear(), m: d.getMonth() }); setStart((range && range.start) || null); setEnd((range && range.end) || null); setOpen(true); };
  const pick = (ymd) => { if (!start || (start && end)) { setStart(ymd); setEnd(null); } else if (ymd >= start) setEnd(ymd); else { setStart(ymd); setEnd(null); } };
  const shift = (delta) => setView((v) => { const d = new Date(v.y, v.m + delta, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const apply = () => { if (!start) return; onChange("custom", { start, end: end || start }); close(); };
  const clearCal = () => { setStart(null); setEnd(null); onChange("all", null); close(); };
  return (
    <div className="relative">
      <button onClick={() => (open ? close() : openMenu())} className={"flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[13px] font-medium transition " + (active ? "border-violet-300 bg-violet-50 text-violet-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50")}>
        <Calendar size={14} className={active ? "text-violet-500" : "text-slate-400"} />{btnLabel}<ChevronDown size={14} className={active ? "text-violet-400" : "text-slate-400"} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={close} />
          {/* Two-pane: quick ranges on the left, a calendar for a custom range on the right. */}
          <div className="absolute left-0 z-20 mt-1 flex w-[482px] max-w-[94vw] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="w-[162px] shrink-0 border-r border-slate-100 py-2">
              {options.map((o) => (
                <button key={o.value} onClick={() => { onChange(o.value, null); close(); }} className={"flex w-full items-center justify-between px-4 py-2 text-left text-[13px] hover:bg-slate-50 " + (o.value === value ? "font-semibold text-violet-700" : "text-slate-600")}>
                  {o.label}{o.value === value && <Check size={15} className="text-violet-600" />}
                </button>
              ))}
            </div>
            <div className="flex-1 p-3">
              <div className="mb-1.5 text-center text-[12px] font-semibold text-slate-500">{headLabel}</div>
              <div className="mb-0.5 flex items-center justify-between">
                <button onClick={() => shift(-1)} className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-50 hover:text-violet-600"><ChevronLeft size={16} /></button>
                <span className="text-[13px] font-semibold text-slate-700">{new Date(view.y, view.m, 1).toLocaleDateString(LOC(), { month: "long", year: "numeric" })}</span>
                <button onClick={() => shift(1)} className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-50 hover:text-violet-600"><ChevronRight size={16} /></button>
              </div>
              <MonthGrid year={view.y} month={view.m} start={start} end={end} onPick={pick} hideCaption />
              <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                {start && <button onClick={clearCal} className="rounded-lg px-3 py-2 text-[13px] font-medium text-slate-500 hover:bg-slate-50">{tr("dateClear")}</button>}
                <button onClick={apply} disabled={!start} className={"rounded-lg px-6 py-2 text-[13px] font-semibold text-white transition " + (start ? "bg-violet-600 hover:bg-violet-700" : "cursor-not-allowed bg-violet-300")}>OK</button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Base folder catalog (meeting types) — the system auto-files meetings into these via AI,
// and the user can pick/create more. Mirrors Read.ai's folder set.
const BASE_FOLDERS = ["Sales Call", "Sales Strategy", "Customer Success", "Customer Support", "Customer Feedback", "Onboarding", "One-on-One", "Planning Meeting", "Partnership Alignment", "Product Demo", "Job Interview", "Program Interview", "Professional Consultation", "Technical Troubleshooting", "Training", "Educational", "Standup", "Kickoff", "Team Meeting", "Meetings"];

// "Smart folder" glyph: a folder with a small AI sparkle (matches Read.ai's folder icon).
function SmartFolderIcon({ size = 16 }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <Folder size={size} className="text-violet-400" />
      <Sparkles size={Math.round(size * 0.5)} className="absolute -bottom-0.5 -right-1 text-violet-500" fill="currentColor" />
    </span>
  );
}

// Per-row folder picker: MULTI-select (a meeting can live in several folders, like Read.ai).
// Checkboxes + Save/Cancel; search; create a new folder; positioned FIXED so the scrolling
// list never clips it. Selection persists via onSave (manual override of AI auto-foldering).
// manual: the company defines the folders (manual folder mode): one folder per meeting, none created here.
function FolderPicker({ meeting, folders, onSave, onCreate, manual = false }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [pos, setPos] = useState(null);
  const [sel, setSel] = useState([]);
  const btnRef = useRef(null);
  const current = (meeting.folders && meeting.folders.length) ? meeting.folders : (meeting.folder ? [meeting.folder] : []);
  const list = folders.filter((f) => !q || f.toLowerCase().includes(q.toLowerCase()));
  const canCreate = !manual && q.trim() && !folders.some((f) => f.toLowerCase() === q.trim().toLowerCase());
  const dirty = JSON.stringify([...sel].sort()) !== JSON.stringify([...current].sort());
  const openMenu = () => {
    const r = btnRef.current && btnRef.current.getBoundingClientRect();
    if (r) { const W = 288, below = window.innerHeight - r.bottom; setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - W - 8)), top: below > 380 ? r.bottom + 4 : null, bottom: below > 380 ? null : window.innerHeight - r.top + 4 }); }
    setSel(current); setQ(""); setOpen(true);
  };
  const toggle = (f) => setSel((s) => (s.includes(f) ? s.filter((x) => x !== f) : manual ? [f] : [...s, f]));
  const createAndCheck = () => { const name = q.trim(); if (!name) return; onCreate(name); setSel((s) => (s.includes(name) ? s : [...s, name])); setQ(""); };
  const save = () => { onSave(meeting.id, sel); setOpen(false); };
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      {current.length ? (
        <button ref={btnRef} onClick={() => (open ? setOpen(false) : openMenu())} className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-slate-100 px-2 py-1 text-[12px] text-slate-600 transition hover:bg-slate-200">
          <SmartFolderIcon size={13} />
          <span className="truncate">{current[0]}{current.length > 1 ? ` +${current.length - 1}` : ""}</span>
          <Lock size={10} className="shrink-0 text-slate-400" />
          <ChevronDown size={12} className="shrink-0 text-slate-400" />
        </button>
      ) : (
        <button ref={btnRef} onClick={() => (open ? setOpen(false) : openMenu())} className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1 text-[12px] text-slate-500 transition hover:bg-slate-50">
          <Folder size={12} className="shrink-0 text-slate-400" /> {tr("addToFolder")} <ChevronDown size={12} className="shrink-0 text-slate-400" />
        </button>
      )}
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[55]" onClick={() => setOpen(false)} />
          <div className="fixed z-[56] flex w-72 flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl" style={{ left: pos.left, top: pos.top != null ? pos.top : undefined, bottom: pos.bottom != null ? pos.bottom : undefined }}>
            <div className="flex items-center gap-2 p-2.5">
              <div className="relative flex-1">
                <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-violet-400" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("searchFoldersPh")} autoFocus className="w-full rounded-lg border border-violet-200 py-2 pl-8 pr-2 text-[13px] outline-none focus:border-violet-400" />
              </div>
              {!manual && <button onClick={createAndCheck} title={tr("createFolderTitle")} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><FolderPlus size={16} /></button>}
            </div>
            <div className="max-h-60 overflow-y-auto px-1.5">
              {list.map((f) => (
                <button key={f} onClick={() => toggle(f)} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition hover:bg-slate-50">
                  <SmartFolderIcon size={16} />
                  <span className="flex flex-1 items-center gap-1.5 truncate text-[14px] text-slate-700">{f}<Lock size={11} className="shrink-0 text-slate-300" /></span>
                  <span className={"flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded border transition " + (sel.includes(f) ? "border-violet-600 bg-violet-600" : "border-slate-300")}>{sel.includes(f) && <Check size={12} className="text-white" />}</span>
                </button>
              ))}
              {canCreate && (
                <button onClick={createAndCheck} className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-[13px] font-medium text-violet-600 transition hover:bg-violet-50"><FolderPlus size={14} /> {tf("createFolderNamed", { q: q.trim() })}</button>
              )}
              {!list.length && !canCreate && <p className="px-2 py-3 text-center text-[13px] text-slate-400">{tr("noFoldersYet")}</p>}
            </div>
            <div className="flex items-center justify-end gap-1 border-t border-slate-100 p-2.5">
              <button onClick={() => setOpen(false)} className="rounded-lg px-3 py-1.5 text-[13px] font-semibold text-violet-600 transition hover:bg-violet-50">{tr("cancel")}</button>
              <button onClick={save} disabled={!dirty} className="rounded-lg bg-violet-600 px-4 py-1.5 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:cursor-default disabled:bg-slate-200 disabled:text-slate-400">{tr("save")}</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// Per-row "⋯" actions menu: Share / Download / Rename / Delete. Fixed-positioned so the
// scrolling list never clips it.
function RowMenu({ onShare, onDownload, onRename, onDelete }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const openMenu = () => {
    const r = btnRef.current && btnRef.current.getBoundingClientRect();
    if (r) { const W = 200, below = window.innerHeight - r.bottom; setPos({ left: Math.max(8, r.right - W), top: below > 220 ? r.bottom + 4 : null, bottom: below > 220 ? null : window.innerHeight - r.top + 4 }); }
    setOpen(true);
  };
  const act = (fn) => (e) => { e.stopPropagation(); setOpen(false); fn(); };
  return (
    <div className="relative flex justify-center" onClick={(e) => e.stopPropagation()}>
      <button ref={btnRef} onClick={(e) => { e.stopPropagation(); open ? setOpen(false) : openMenu(); }} className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"><MoreHorizontal size={16} /></button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[55]" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div className="fixed z-[56] w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl" style={{ left: pos.left, top: pos.top != null ? pos.top : undefined, bottom: pos.bottom != null ? pos.bottom : undefined }}>
            <button onClick={act(onShare)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Share2 size={15} className="text-slate-400" /> {tr("share")}</button>
            {onDownload && <button onClick={act(onDownload)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Download size={15} className="text-slate-400" /> {tr("download")}</button>}
            <button onClick={act(onRename)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Pencil size={15} className="text-slate-400" /> {tr("renameReport2")}</button>
            <button onClick={act(onDelete)} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-rose-600 hover:bg-rose-50"><Trash2 size={15} /> {tr("deleteReport2")}</button>
          </div>
        </>
      )}
    </div>
  );
}

// Participant-count chip -> popover: THIS meeting's participants + their resolved emails + copy.
function PeoplePopover({ meeting, emailBook = {} }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const { people, withEmail, invited } = meetingPeople(meeting, emailBook);
  const emails = withEmail.map((p) => p.email);
  const count = people.length;
  const place = () => { const r = btnRef.current && btnRef.current.getBoundingClientRect(); if (r) { const below = window.innerHeight - r.bottom; setPos({ left: Math.max(8, r.left), top: below > 300 ? r.bottom + 4 : null, bottom: below > 300 ? null : window.innerHeight - r.top + 4 }); } };
  const toggle = (e) => { e.stopPropagation(); if (open) { setOpen(false); } else { place(); setOpen(true); } }; // click to open, click again / outside to close
  const copyEmails = async (e) => { e.stopPropagation(); try { await navigator.clipboard.writeText(emails.join(", ")); toast(emails.length ? `Copied ${emails.length} email${emails.length > 1 ? "s" : ""}` : "No emails on file for this meeting"); } catch (err) {} };
  return (
    <span className="relative" onClick={(e) => e.stopPropagation()}>
      <button ref={btnRef} onClick={toggle} className="flex items-center gap-1 text-[12px] text-slate-400 transition hover:text-violet-600"><Users size={12} /> {count}</button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[55]" onClick={(e) => { e.stopPropagation(); setOpen(false); }} />
          <div className="fixed z-[56] w-64 rounded-xl border border-slate-200 bg-white p-2 shadow-2xl" style={{ left: pos.left, top: pos.top != null ? pos.top : undefined, bottom: pos.bottom != null ? pos.bottom : undefined }}>
            <div className="flex items-center justify-between px-2 py-1">
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{tr("participants2")}</span>
              {emails.length > 0 && <button onClick={copyEmails} className="flex items-center gap-1 text-[11px] font-semibold text-violet-600 hover:text-violet-700"><Copy size={11} /> {tr("copyEmails2")}</button>}
            </div>
            <div className="max-h-64 overflow-y-auto">
              {people.map((p, i) => (
                <div key={i} className="flex items-center gap-2 rounded-lg px-2 py-1.5">
                  <Avatar name={p.name || p.email} email={p.email} size={22} />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] text-slate-700">{p.name || p.email}</div>
                    {p.name && <div className="truncate text-[11px] text-slate-400">{p.email || tr("noEmailOnFile")}</div>}
                  </div>
                </div>
              ))}
              {!people.length && <div className="px-2 py-3 text-center text-[12px] text-slate-400">{tr("noParticipantData2")}</div>}
              {invited.length > 0 && (
                <>
                  <div className="mt-1 border-t border-slate-100 px-2 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">{tr("invitedDidntJoin")}</div>
                  {invited.map((p, i) => (
                    <div key={`inv-${i}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 opacity-60">
                      <Avatar name={p.name || p.email} email={p.email} size={22} />
                      <div className="min-w-0">
                        <div className="truncate text-[13px] text-slate-600">{p.name || p.email}</div>
                        {p.name && <div className="truncate text-[11px] text-slate-400">{p.email || tr("noEmailOnFile")}</div>}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </span>
  );
}

const normName = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
const isEmail = (e) => /^[^\s,<>"]+@[^\s,<>"]+\.[^\s,<>"]+$/.test(e);
// The real people of THIS meeting (per-meeting, independent), from two truthful sources:
//   1) the calendar invitees (meeting.attendees) - this is where a participant's EMAIL lives, and
//   2) the participants the report detected (meeting.participants), resolved to an email via the
//      directory when we know it.
// We deliberately do NOT use the report's share recipients (people it was shared with != who was
// in the meeting). Returns { withEmail:[{name,email}], noEmail:[{name}] } deduped by email.
// Unresolved diarization labels ("Speaker C", "Guest 2", "Participant") are NOT real people -
// they must never appear in any participant list (popover, share dialog, cards, count).
const isPlaceholderName = (n) => {
  const s = String(n || "").trim();
  // Also drop a screen-share TILE captured as a "person" ("Santiago Llorach's presentation" / "Presentación de X").
  return !s || /(?:'s|’s|s') presentation$|presentaci[oó]n de\b|\bpresentation$/i.test(s) || /^(speaker|guest|participant|unknown|user|persona|invitado|orador)\s*[a-z0-9]{0,3}$/i.test(s);
};
// Strip accents so "Nicolás" and "nicolas" compare equal.
const deaccent = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const firstToken = (n) => deaccent(n).trim().toLowerCase().split(/[\s(]+/)[0] || "";
// ALL name-ish tokens (first, middle, last), so matching still works when a meeting display name is
// in a different order than the calendar invite (surname-first "Benech Nicolas", a middle name, or
// "Nico B."). Drops 1-char tokens (initials) so "N" can't match everything.
const nameTokens = (n) => deaccent(n).trim().toLowerCase().split(/[\s(,.]+/).filter((t) => t.length >= 2);
const emailLocalTokens = (e) => deaccent(e).toLowerCase().split("@")[0].replace(/[._\-0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
const emailUserFlat = (e) => deaccent(e).toLowerCase().split("@")[0].replace(/[^a-z]/g, "");
const nameFromEmail = (e) => { const t = emailLocalTokens(e)[0] || String(e || "").split("@")[0]; return t ? t[0].toUpperCase() + t.slice(1) : String(e || ""); };
const sharedPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
// Two name-ish tokens refer to the same person when one is a prefix/extension of the other, OR
// they share a >=4-char prefix (catches a first name vs a mashed username, e.g. "nicolas" vs
// "nicoobenech"). Short tokens (<4) must match exactly to avoid merging "ana"/"andres".
const nameMatch = (ft, tok) => {
  if (!ft || !tok) return false;
  if (ft === tok || tok.startsWith(ft) || ft.startsWith(tok)) return true;
  return Math.min(ft.length, tok.length) >= 4 && sharedPrefix(ft, tok) >= 4;
};
// Generic mailbox local-parts that are NOT a person's name - they must never drive a match
// (info@, team@, sales@... would otherwise "match" anyone).
const GENERIC_LOCALS = new Set(["info", "team", "admin", "hello", "contact", "sales", "support", "office", "noreply", "no-reply", "hi", "me", "mail", "email", "help", "hola", "ventas", "soporte"]);
// How strongly a DETECTED participant name matches an INVITED attendee (0 = not the same person).
// We compare ALL tokens of both (not just the first), so a Meet display name in any order still
// matches the invite; scored so a first-name / whole-name hit outranks a surname-only or an
// email-token hit (used to resolve who claims a shared detected name). This is the fix for the false
// "didn't join": roster/display names are often surname-first, a middle name, or "Nico B.", which
// first-token-only matching missed.
const matchScore = (speakerName, att) => {
  const sTok = nameTokens(speakerName);
  if (!sTok.length) return 0;
  const aTok = att.name ? nameTokens(att.name) : [];
  const eTok = emailLocalTokens(att.email).filter((t) => !GENERIC_LOCALS.has(t));
  // Count matching NAME tokens (order-independent) so a FULLER match always outscores a first-name-only
  // one: this is what lets the real "Ana Gomez" joiner outrank a same-first-name "Ana Perez" for the
  // detected "Ana Gomez" speaker, regardless of calendar order (the earlier version tied at 3 and let
  // attendee order decide, which could still flag the real joiner as didn't-join).
  let nameHits = 0;
  for (const s of sTok) if (aTok.some((a) => nameMatch(s, a))) nameHits++;
  if (nameHits > 0) {
    const firstBoth = aTok[0] && nameMatch(sTok[0], aTok[0]);
    return (firstBoth ? 10 : 4) + nameHits * 2; // first-name anchor + reward per extra matching token
  }
  if (sTok.some((s) => eTok.some((t) => nameMatch(s, t)))) return 1; // any token vs an email local-part token (weakest)
  return 0;
};
const samePerson = (speakerName, att) => matchScore(speakerName, att) > 0;
const fullerName = (a, b) => {
  const A = String(a || "").trim(), B = String(b || "").trim();
  if (!A) return B; if (!B) return A;
  return (B.split(/\s+/).length > A.split(/\s+/).length || B.length > A.length) ? B : A;
};
// Prefer the diarized real name when the calendar invite has no name, or its "name" is just the
// email username (Google sometimes returns "nicoobenech" as the display name). Otherwise keep the
// fuller of the two.
const preferName = (att, speaker) => {
  const A = String(att.name || "").trim();
  if (!A) return speaker;
  if (deaccent(A).toLowerCase().replace(/[^a-z]/g, "") === emailUserFlat(att.email)) return speaker;
  return fullerName(A, speaker);
};

// Build ONE deduped person list. Invited attendees are the source of truth (name + email);
// diarized speakers only add people who did not have an invite, and upgrade a blank invite
// name with the fuller diarized one. Placeholder labels are dropped everywhere.
function meetingPeople(meeting, emailBook = {}) {
  const attByEmail = new Map();
  (meeting.attendees || []).forEach((a) => {
    const email = String((typeof a === "string" ? a : (a && a.email)) || "").toLowerCase();
    if (!isEmail(email)) return;
    const name = (a && typeof a === "object" && a.name) || "";
    const cur = attByEmail.get(email);
    if (!cur) attByEmail.set(email, { email, name });
    else if (!cur.name && name) cur.name = name;
  });
  const atts = [...attByEmail.values()];
  // Everyone the report detected IN the meeting: diarized speakers + roster-captured joiners
  // (stored as talkPct 0). Placeholder labels ("Speaker C", "Guest 2") are not real people.
  const speakers = (meeting.participants || []).map((p) => p && p.name).filter((n) => n && !isPlaceholderName(n));

  // 1) Match each invited attendee to the BEST-scoring unused detected participant. Attendees are
  //    resolved strongest-match-first (a solid first-name match claims its speaker before a weak
  //    surname/email match), and no speaker is matched to two attendees (the `used` set). This
  //    replaces the old greedy first-token findIndex that both MISSED reordered/nickname names and
  //    let the first same-first-name attendee steal a speaker from the real joiner.
  const used = new Set();
  const order = atts.map((a) => ({ a, best: Math.max(0, ...speakers.map((s) => matchScore(s, a))) })).sort((x, y) => y.best - x.best);
  const rowByEmail = new Map();
  for (const { a } of order) {
    let bi = -1, bs = 0;
    speakers.forEach((s, idx) => { if (used.has(idx)) return; const sc = matchScore(s, a); if (sc > bs) { bs = sc; bi = idx; } });
    let joined = false, name = a.name;
    if (bi >= 0) { used.add(bi); joined = true; name = preferName(a, speakers[bi]); }
    rowByEmail.set(a.email, { a, name, joined });
  }
  const rows = atts.map((a) => rowByEmail.get(a.email));
  // 2) Residual pairing: if EXACTLY one attendee and one participant are still unmatched, and
  //    their names don't clearly conflict, they are the same person (a username that just didn't
  //    parse to the real first name, e.g. nicoobenech@gmail.com == "Nicolas"). This is what stops
  //    the same person from showing twice. Guarded so a genuine walk-in guest + a real no-show
  //    (names that share nothing) are NOT merged.
  const openSpk = speakers.map((s, i) => i).filter((i) => !used.has(i));
  const openRow = rows.filter((r) => !r.joined);
  if (openSpk.length === 1 && openRow.length === 1) {
    const si = openSpk[0], r = openRow[0], s = speakers[si];
    const fa = firstToken(r.a.name), fs = firstToken(s);
    const conflict = fa && fs && !nameMatch(fs, fa) && sharedPrefix(fs, fa) < 3;
    const own = emailBook[normName(s)];
    const speakerIsElsewhere = isEmail(own) && own !== r.a.email;
    if (!conflict && !speakerIsElsewhere) { used.add(si); r.joined = true; r.name = preferName(r.a, s); }
  }

  // 3) Split invited attendees into joined vs invited-but-didn't-join. We only claim someone did NOT
  //    join when the report actually detected participants; with none detected the join status is
  //    unknown, so everyone is shown as a normal participant. The false "didn't join" is prevented by
  //    the improved matching above (multi-token, best-score) + the residual 1-1 rescue below - NOT by
  //    suppressing the flag whenever a body is unmatched (that would show a genuine no-show sitting
  //    next to a walk-in guest as "joined").
  const detected = speakers.length > 0;
  const joined = [], invited = [];
  rows.forEach((r) => {
    const person = { name: r.name || nameFromEmail(r.a.email), email: r.a.email };
    (r.joined || !detected ? joined : invited).push(person);
  });
  // 4) Detected participants with no matching invite = real extra guests (resolve email if known).
  speakers.forEach((s, idx) => {
    if (used.has(idx)) return;
    const e = emailBook[normName(s)];
    if (e && joined.some((p) => p.email === e)) return; // already listed via attendee
    joined.push({ name: s, email: isEmail(e) ? e : "" });
  });

  const people = joined; // "people" = who actually participated (deduped)
  const withEmail = joined.filter((p) => p.email);
  const noEmail = joined.filter((p) => !p.email);
  return { people, withEmail, noEmail, joined, invited };
}
function meetingParticipantEmails(meeting, emailBook = {}) {
  return meetingPeople(meeting, emailBook).withEmail.map((p) => p.email);
}

// Reports "Participants" column: quick-copy guest emails + email guests (Gmail compose). Tooltips on hover.
function ParticipantsCell({ meeting, emailBook }) {
  const emails = meetingParticipantEmails(meeting, emailBook);
  const copy = (e) => { e.stopPropagation(); if (!emails.length) return toast("No participant emails on file"); navigator.clipboard.writeText(emails.join(", ")).then(() => toast(`Copied ${emails.length} email${emails.length > 1 ? "s" : ""}`)).catch(() => {}); };
  const mail = (e) => { e.stopPropagation(); if (!emails.length) return toast("No participant emails on file"); window.open("https://mail.google.com/mail/?view=cm&fs=1&to=" + encodeURIComponent(emails.join(",")) + "&su=" + encodeURIComponent(meeting.title || "Meeting"), "_blank"); };
  const faded = emails.length ? "" : " opacity-40";
  const tip = "pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg transition group-hover:opacity-100";
  return (
    <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <div className="group relative">
        <button onClick={copy} className={"flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-violet-600" + faded}><Copy size={15} /></button>
        <span className={tip}>{tr("copyGuestEmails2")}</span>
      </div>
      <div className="group relative">
        <button onClick={mail} className={"flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-violet-600" + faded}><Mail size={15} /></button>
        <span className={tip}>{tr("emailGuests2")}</span>
      </div>
    </div>
  );
}

export function ReportsList({ meetings, pendingDeletions = [], onOpen, onUpload, onAsk, t, onRefresh, folderFilter, onClearFolder, user, onRename, onDelete }) {
  const [q, setQ] = useState("");
  const [ask, setAsk] = useState("");
  const [showCrm, setShowCrm] = useState(true);
  const [showAllFailures, setShowAllFailures] = useState(false);
  const [renaming, setRenaming] = useState(null);   // meeting being renamed
  const [renameVal, setRenameVal] = useState("");
  const [deleting, setDeleting] = useState(null);    // meeting pending delete confirm
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [fOwner, setFOwner] = useState("all");
  const [fDate, setFDate] = useState("all");
  const [fRange, setFRange] = useState(null); // {start,end} YYYY-MM-DD when fDate === "custom"
  const [fType, setFType] = useState("all");
  const [fSource, setFSource] = useState("all");
  const [fFolder, setFFolder] = useState("all");
  const [sel, setSel] = useState(() => new Set()); // selected meeting ids for bulk actions
  const [showAnalytics, setShowAnalytics] = useState(false); // inline analytics over the selection
  const [bulkBusy, setBulkBusy] = useState("");     // "" | "doc" | "deck"
  const [bulkDoc, setBulkDoc] = useState(null);     // { doc, meta }
  const [bulkDeck, setBulkDeck] = useState(null);   // { deck, theme, imgUrls, meta }
  const toggleSel = (id) => setSel((prev) => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // Auto-share reports with meeting participants: the same share level as Settings > Report Sharing
  // (api/lib/recap-prefs.js). Default OFF ("Only me"); this quick switch never shares outside the organization.
  const [autoShare, setAutoShare] = useState(false);
  useEffect(() => { fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d) setAutoShare((d.share_level || "me") !== "me"); }).catch(() => {}); }, []);
  const toggleAutoShare = () => { const v = !autoShare; setAutoShare(v); fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sharing_prefs: { shareLevel: v ? "org" : "me" } }) }).then(() => toast(v ? t("autoShareOnMsg") : t("autoShareOffMsg"))).catch(() => {}); };
  const genBulkDoc = async (regenerate) => {
    if (bulkBusy) return; setBulkBusy("doc");
    try {
      const r = await fetch("/api/document", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingIds: [...sel], regenerate: !!regenerate }) });
      const d = await r.json();
      if (r.status === 429) { toast("You've hit your plan's limit for AI documents - upgrade in Plans for more."); return; }
      if (!r.ok || !d.doc) { toast("Couldn't generate the document"); return; }
      setBulkDoc({ doc: d.doc, meta: d.meta });
    } catch (e) { toast("Network error"); } finally { setBulkBusy(""); }
  };
  const genBulkDeck = async (regenerate) => {
    if (bulkBusy) return; setBulkBusy("deck");
    try {
      const r = await fetch("/api/slides", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingIds: [...sel], slideCount: 10, themeId: "sleek-dark", regenerate: !!regenerate }) });
      const d = await r.json();
      if (r.status === 429) { toast("You've hit your plan's limit for presentations - upgrade in Plans for more."); return; }
      if (!r.ok || !d.deck) { toast("Couldn't generate the deck"); return; }
      const deck = coerceDeck(d.deck, { wantN: 10, imageCount: (d.genImages || []).length });
      setBulkDeck({ deck, theme: getTheme(d.themeId || "sleek-dark"), imgUrls: d.genImages || [], meta: d.meta });
    } catch (e) { toast("Network error"); } finally { setBulkBusy(""); }
  };
  const [manualFolders, setManualFolders] = useState([]);
  useEffect(() => { store.get("octomeet:folders", []).then((f) => setManualFolders(Array.isArray(f) ? f : [])); }, []);
  // Only folders actually in use (AI-assigned across meetings) + ones you created manually.
  // The BASE_FOLDERS catalog is just the AI's classification vocabulary, NOT the UI list -
  // a folder appears here once a meeting actually uses it (or you create it).
  const allFolders = useMemo(() => [...new Set([...meetings.flatMap((m) => m.folders || (m.folder ? [m.folder] : [])).filter(Boolean), ...manualFolders])].sort(), [meetings, manualFolders]);
  // Company in manual folder mode: only the folders of this person's teams (all for admins), from /api/me; saved by id.
  const myCompanyFolders = user?.org?.folderMode === "manual" ? (user.org.myFolders || []) : null;
  const saveFolders = async (meetingId, folders) => {
    const body = myCompanyFolders ? { meetingId, folderId: myCompanyFolders.find((f) => f.name === folders[0])?.id || null } : { meetingId, folders };
    try { await fetch("/api/meeting-folder", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }); } catch (e) { /* ignore */ }
    toast(folders.length ? "Saved to " + folders.length + (folders.length > 1 ? " folders" : " folder") : "Removed from folders"); if (onRefresh) onRefresh();
  };
  const companyFolders = myCompanyFolders ? myCompanyFolders.map((f) => f.name) : null;
  const canDownload = !(user?.org && user.org.canDownload === false);
  const createFolder = (name) => setManualFolders((prev) => { const next = [...new Set([...prev, name])]; store.set("octomeet:folders", next); return next; });

  // Quick download of a single report as Markdown (from "⋯ → Download").
  const downloadMeeting = (m) => {
    const L = [`# ${m.title}`, "", `${fmtDateFull(m.date)} · ${m.timeStart} - ${m.timeEnd}`, `Octo Score: ${m.scores?.overall ?? "-"}`, ""];
    if (m.summary) L.push("## Summary", m.summary, "");
    if (m.keyTakeaways?.length) { L.push("## Key Takeaways"); m.keyTakeaways.forEach((k) => L.push(`- ${k}`)); L.push(""); }
    if (m.keyQA?.length) { L.push("## Key Questions"); m.keyQA.forEach((k) => L.push(`- **${k.q}**${k.a ? `\n  ${k.a}` : ""}`)); L.push(""); }
    if (m.actionItems?.length) { L.push("## Action Items"); m.actionItems.forEach((a) => L.push(`- [ ] ${a.task}${a.owner ? ` (${a.owner})` : ""}${a.due ? ` - due ${a.due}` : ""}`)); L.push(""); }
    if (m.nextSteps?.length) { L.push("## Next Steps"); m.nextSteps.forEach((n) => L.push(`- ${typeof n === "string" ? n : n.task || ""}`)); L.push(""); }
    if (m.chapters?.length) { L.push("## Chapters & Topics"); m.chapters.forEach((c) => L.push(`### ${c.title}${c.t ? ` (${c.t})` : ""}${c.summary ? `\n${c.summary}` : ""}`)); L.push(""); }
    const blob = new Blob([L.join("\n")], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `${m.title.replace(/[^\w\s-]/g, "").trim() || "report"}.md`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000); toast("Downloaded");
  };
  const submitRename = () => { if (renaming && renameVal.trim()) { onRename && onRename(renaming, renameVal.trim()); toast("Renamed"); } setRenaming(null); };
  const confirmDelete = async () => {
    if (!deleting || deleteBusy || !onDelete) return;
    setDeleteBusy(true);
    try { if (await onDelete(deleting)) setDeleting(null); } finally { setDeleteBusy(false); }
  };

  // Failed captures stay in their own activity list, never among completed reports.
  const INCOMPLETE = ["scheduled", "joining", "in_call", "recording", "processing"];
  const sourceOpts = useMemo(() => [{ value: "all", label: tr("allSources") }, ...[...new Set(meetings.map((m) => m.source).filter(Boolean))].map((s) => ({ value: s, label: s }))], [meetings]);
  const folderOpts = useMemo(() => [{ value: "all", label: tr("allFoldersOpt") }, ...[...new Set(meetings.flatMap((m) => m.folders || (m.folder ? [m.folder] : [])).filter(Boolean))].map((s) => ({ value: s, label: s }))], [meetings]);
  const typeOpts = [{ value: "all", label: tr("allTypes2") }, { value: "completed", label: tr("completed2") }, { value: "processing", label: tr("inProgress") }, { value: "failed", label: tr("failedCapturesTitle") }];
  const changeType = value => { setFType(value); setShowAllFailures(false); setSel(new Set()); setShowAnalytics(false); };
  const dateOpts = [{ value: "all", label: tr("anytimeOpt") }, { value: "today", label: tr("todayOpt") }, { value: "last7", label: "Last 7 days" }, { value: "last30", label: "Last 30 days" }, { value: "last90", label: "Last 90 days" }, { value: "last6mo", label: "Last 6 months" }, { value: "last12mo", label: "Last 12 months" }];
  const ownerOpts = [{ value: "all", label: tr("allReportsOpt") }, { value: "mine", label: tr("myReportsOpt"), sub: tr("ownedOrInvited") }, { value: "real", label: tr("recordedByOctomeet") }];

  // Date & Time column sort direction - newest first by default; the header toggles it.
  const [sortDir, setSortDir] = useState("desc");
  const matchingMeetings = useMemo(
    () => meetings
      .filter((m) => !folderFilter || (m.folders || (m.folder ? [m.folder] : [])).includes(folderFilter))
      .filter((m) => fOwner === "all" || (fOwner === "mine" ? !m.shared : m.real))
      .filter((m) => fSource === "all" || m.source === fSource)
      .filter((m) => fFolder === "all" || (m.folders || (m.folder ? [m.folder] : [])).includes(fFolder))
      .filter((m) => {
        if (fDate === "all") return true;
        if (fDate === "custom") { if (!fRange || !fRange.start) return true; return m.date >= fRange.start && m.date <= (fRange.end || fRange.start); }
        const d = daysAgo(m.date), CAP = { today: 0, last7: 7, last30: 30, last90: 90, last6mo: 183, last12mo: 365 };
        return d <= (CAP[fDate] != null ? CAP[fDate] : 31);
      })
      .filter((m) => {
        if (!q) return true;
        const s = q.toLowerCase();
        const hay = (m.title + " " + (m.summary || "") + " " + (m.participants || []).map((p) => p.name).join(" ") + " " + (m.contacts || []).map((c) => c.name + " " + c.email).join(" ")).toLowerCase();
        return hay.includes(s);
      })
      .sort((a, b) => (sortDir === "asc" ? whenMs(a) - whenMs(b) : whenMs(b) - whenMs(a))),
    [meetings, q, folderFilter, fOwner, fDate, fRange, fSource, fFolder, sortDir]
  );
  const filtered = useMemo(() => fType === "failed" ? [] : matchingMeetings.filter((m) => fType === "processing"
    ? m.real && INCOMPLETE.includes(m.status) : !m.real || m.status === "done"), [matchingMeetings, fType]);
  const failed = useMemo(() => fType === "failed" ? failedCaptures(matchingMeetings) : [], [matchingMeetings, fType]);
  const groups = useMemo(() => {
    const order = ["TODAY", "THIS WEEK", "THIS MONTH", "EARLIER"];
    const by = {};
    filtered.forEach((m) => { const b = bucketOf(m.date); (by[b] = by[b] || []).push(m); });
    return order.filter((o) => by[o]).map((o) => ({ label: o, items: by[o] }));
  }, [filtered]);

  // INSTANT-OPEN PREWARM (bug 4): warm the mp4 head (moov, written +faststart) + first seconds of the
  // NEWEST few recordings so opening their report plays with no buffer wait. A detached
  // <video preload="auto"> is self-limiting (Chrome fills a small forward buffer, a few MB, then stops
  // until playback), so this never downloads whole recordings - and it warms the SAME byte-0 URL the
  // player uses, so the player reuses the media cache. Owner list only (never the shared single view).
  const warmRef = useRef(new Map());
  useEffect(() => {
    const want = [...filtered].sort((a, b) => (b.at || 0) - (a.at || 0)).filter((m) => m.video && /^https?:/.test(m.video)).slice(0, 3);
    const wantIds = new Set(want.map((m) => m.id));
    const cache = warmRef.current;
    for (const [id, el] of cache) { if (!wantIds.has(id)) { try { el.removeAttribute("src"); el.load(); } catch (e) {} cache.delete(id); } }
    for (const m of want) {
      if (cache.has(m.id)) continue;
      try { const el = document.createElement("video"); el.preload = "auto"; el.muted = true; el.src = m.video; el.load(); cache.set(m.id, el); } catch (e) {}
    }
  }, [filtered]);
  useEffect(() => () => { for (const [, el] of warmRef.current) { try { el.removeAttribute("src"); el.load(); } catch (e) {} } warmRef.current.clear(); }, []);
  // GENUINELY recording only: in_call/recording (the bot is IN and capturing) with a recent
  // heartbeat. "joining" (bot still waiting in the lobby, up to 10 min) is NOT shown - it caused
  // a stuck "joining: X" banner when a rescheduled meeting was never held. The heartbeat gate
  // (<13 min; worker beats every 5 min) drops any row a dead worker left behind.
  const live = useMemo(() => meetings.filter((m) => m.real && ["in_call", "recording"].includes(m.status) && (Date.now() - (m.syncedAt || 0)) < 13 * 60000), [meetings]);
  const proc = useMemo(() => meetings.filter((m) => m.real && m.status === "processing"), [meetings]);
  // Zoom meetings from now on that nothing can record until the person connects Zoom (server reason on the row).
  const zoomSkipped = useMemo(() => meetings.filter((m) => m.real && m.status === "skipped" && zoomNeedsConnect(m.error) && whenMs(m) > Date.now() - 3600000), [meetings]);
  const processingDelayed = delayedProcessingCount(proc) > 0;
  const selectedMeetings = filtered.filter((m) => sel.has(m.id));
  const allSelected = filtered.length > 0 && filtered.every((m) => sel.has(m.id));
  const toggleAll = () => setSel(allSelected ? new Set() : new Set(filtered.map((m) => m.id)));
  // Directory of name -> email built from every known contact (calendar attendees + shared people)
  // + the owner. Used to resolve each meeting's participant NAMES to emails.
  const emailBook = useMemo(() => {
    const b = {};
    const add = (name, email) => { if (name && email) b[normName(name)] = String(email).toLowerCase(); };
    if (user && user.name && user.email) add(user.name, user.email);
    meetings.forEach((mm) => (mm.contacts || []).forEach((c) => add(c.name, c.email)));
    return b;
  }, [meetings, user]);

  return (
    <>
      <div className="border-b border-slate-200 bg-white px-6 pt-3">
        {/* Single top row: the active "Reports" tab on the LEFT (a bit larger), auto-share toggle +
            refresh + Upload on the RIGHT. One row shorter than the old layout (no dead space). */}
        <div className="mb-3 flex items-center justify-between">
          <span className="border-b-2 border-violet-600 pb-1.5 text-lg font-bold text-violet-700">{t("reportsTab")}</span>
          <div className="flex items-center gap-3">
            <button onClick={toggleAutoShare} role="switch" aria-checked={autoShare}
              title={t("autoShareParticipants")}
              className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition ${autoShare ? "bg-violet-600 text-white shadow-sm hover:bg-violet-500" : "border border-slate-200 bg-white text-slate-500 hover:border-violet-300 hover:text-violet-700"}`}>
              <Share2 size={15} />
              {t("autoShareParticipants")}
              <span className={`ml-0.5 flex h-4 w-7 items-center rounded-full p-0.5 transition ${autoShare ? "justify-end bg-white/30" : "justify-start bg-slate-200"}`}>
                <span className="h-3 w-3 rounded-full bg-white shadow" />
              </span>
            </button>
            <button onClick={() => { if (onRefresh) onRefresh(); toast("Refreshed"); }} className="flex items-center gap-1.5 text-[13px] text-slate-400 transition hover:text-slate-600"><RefreshCw size={13} /> {t("lastRefreshed")}</button>
            <button onClick={onUpload} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-violet-500">
              <Upload size={15} /> {t("upload")}
            </button>
          </div>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); if (ask.trim()) onAsk(ask.trim()); }}
          className="mb-3 flex items-center gap-2 rounded-xl border border-slate-200 bg-white shadow-sm px-3 py-2 focus-within:border-violet-400">
          <button type="button" className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-slate-400"><Globe size={15} /><ChevronDown size={13} /></button>
          <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder={t("askAnything")}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400" />
          <button type="submit" className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white transition hover:bg-violet-500 disabled:opacity-40" disabled={!ask.trim()}>
            <Send size={15} />
          </button>
        </form>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
          <PendingDeletions items={pendingDeletions} lang={CUR_LANG} onComplete={onDelete ? id => onDelete({ id, real: true }) : null} />
          <>
            {fType !== "failed" && <BotGuestCard />}
            {zoomSkipped.length > 0 && fType !== "failed" && (
              <div role="status" className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
                <AlertTriangle size={16} className="shrink-0 text-amber-600" />
                <span className="flex-1 text-sm text-slate-700">{zoomSkipped.length === 1 ? zoomSkipText(zoomSkipped[0].error) : tf("zoomSkippedBanner", { n: zoomSkipped.length })}</span>
                <a href={ZOOM_CONNECT_URL} className="inline-flex min-h-11 items-center rounded-lg bg-violet-600 px-3 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("connectZoom")}</a>
              </div>
            )}
            {(live.length > 0 || proc.length > 0) && (
              <div role="status" className={"mb-5 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3 " + (live.length ? "border-rose-200 bg-rose-50" : "border-violet-200 bg-violet-50")}>
                {live.length ? (
                  <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" /></span>
                ) : processingDelayed ? <Clock size={15} className="shrink-0 text-violet-600" /> : <Loader2 size={15} className="shrink-0 animate-spin text-violet-600 motion-reduce:animate-none" />}
                <span className="min-w-0 flex-1 break-words text-sm font-medium text-slate-700">
                  {live.length
                    ? tf("liveRecordingBanner", { title: live[0].title, more: live.length > 1 ? tf("liveRecMore", { n: live.length - 1 }) : "" })
                    : proc.length === 1 ? tf(processingDelayed ? "delayedProcessingBanner" : "processingMeetingBanner", { title: proc[0].title })
                    : processingDelayed ? tf("delayedProcessingMany", { n: delayedProcessingCount(proc) }) : tf("processingMeetingsBanner", { n: proc.length })}
                </span>
                {!live.length && proc.length === 1 && proc[0].savedRecording && <a href={proc[0].savedRecording} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"><Play size={15} />{tr("savedRecording")}</a>}
                <button onClick={onRefresh} className="flex min-h-11 items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-slate-600 shadow-sm hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"><RefreshCw size={12} /> {tr("refreshBtn")}</button>
              </div>
            )}
            {fType !== "processing" && fType !== "failed" && showCrm && (
              <div className="mb-5 flex flex-wrap items-center gap-3 rounded-xl border border-cyan-100 bg-gradient-to-r from-cyan-50 to-violet-50 px-4 py-3">
                <span className="rounded-md bg-violet-100 px-2 py-0.5 text-[11px] font-bold text-violet-700">✨ {tr("newBadge")}</span>
                <span className="flex-1 text-sm text-slate-700">{tr("crmBannerMsg")}</span>
                <button onClick={() => toast("Connect HubSpot - coming soon")} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-semibold text-white hover:bg-slate-800"><span className="rounded bg-white p-0.5"><BrandIcon name="hubspot" size={14} /></span> {tr("addHubspot")}</button>
                <button onClick={() => toast("Connect Salesforce - coming soon")} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-semibold text-white hover:bg-slate-800"><span className="rounded bg-white p-0.5"><BrandIcon name="salesforce" size={14} /></span> {tr("addSalesforce")}</button>
                <button onClick={() => setShowCrm(false)} className="text-[13px] font-medium text-slate-500 hover:text-slate-700">{tr("dismiss")}</button>
              </div>
            )}

            <div className="mb-1 flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("searchMCP")}
                  className="w-72 rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-[13px] outline-none focus:border-violet-400" />
              </div>
              {folderFilter && (
                <span className="flex items-center gap-1.5 rounded-lg bg-violet-50 px-3 py-2 text-[13px] font-semibold text-violet-700"><Folder size={13} /> {folderFilter}<button onClick={onClearFolder} className="ml-1 text-violet-400 hover:text-violet-700"><X size={13} /></button></span>
              )}
              <FilterDropdown label={t("allReports")} icon={Filter} value={fOwner} onChange={setFOwner} options={ownerOpts} />
              <DateFilterDropdown label={t("anytime")} value={fDate} range={fRange} onChange={(v, r) => { setFDate(v); setFRange(r); }} options={dateOpts} />
              <FilterDropdown label={t("source")} value={fSource} onChange={setFSource} options={sourceOpts} />
              <FilterDropdown label={t("folder")} value={fFolder} onChange={setFFolder} options={folderOpts} />
              <FilterDropdown label={t("type")} value={fType} onChange={changeType} options={typeOpts} constrain />
              {(fOwner !== "all" || fDate !== "all" || fSource !== "all" || fFolder !== "all" || fType !== "all") && (
                <button onClick={() => { setFOwner("all"); setFDate("all"); setFRange(null); setFSource("all"); setFFolder("all"); changeType("all"); }} className="text-[12px] font-semibold text-slate-400 hover:text-slate-600">{tr("clearFilters")}</button>
              )}
              <div className="flex-1" />
              {/* Bulk actions: always visible + active-looking. Hover shows a hint until a selection is made. */}
              {fType !== "failed" && <>
              <div className="group relative">
                <button onClick={() => (sel.size ? setShowAnalytics((v) => !v) : toast("Select one or more meetings first"))}
                  className={"flex items-center gap-1.5 rounded-lg border px-3 py-2 text-[13px] font-semibold transition " + (showAnalytics && sel.size ? "border-violet-500 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600 hover:bg-slate-50")}><BarChart3 size={14} /> {tr("analytics")}</button>
                {sel.size === 0 && <span className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-[11.5px] font-normal leading-snug text-white opacity-0 shadow-xl transition group-hover:opacity-100">{tr("selMeetingsAnalytics")}</span>}
              </div>
              <div className="group relative">
                <button onClick={() => (sel.size ? genBulkDoc() : toast("Select one or more meetings first"))} disabled={!!bulkBusy}
                  className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60">{bulkBusy === "doc" ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} {tr("aiDoc")}</button>
                {sel.size === 0 && <span className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-[11.5px] font-normal leading-snug text-white opacity-0 shadow-xl transition group-hover:opacity-100">{tr("selMeetingsDoc")}</span>}
              </div>
              <div className="group relative">
                <button onClick={() => (sel.size ? genBulkDeck() : toast("Select one or more meetings first"))} disabled={!!bulkBusy}
                  className="flex items-center gap-1.5 rounded-lg border border-violet-300 px-3 py-2 text-[13px] font-semibold text-violet-700 transition hover:bg-violet-50 disabled:opacity-60">{bulkBusy === "deck" ? <Loader2 size={14} className="animate-spin" /> : <Presentation size={14} />} {tr("presentation")}</button>
                {sel.size === 0 && <span className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-52 rounded-lg bg-slate-900 px-3 py-2 text-left text-[11.5px] font-normal leading-snug text-white opacity-0 shadow-xl transition group-hover:opacity-100">{tr("selMeetingsPres")}</span>}
              </div>
              </>}
            </div>
            {fType === "failed" && (
              <section aria-label={tr("failedCapturesTitle")} className="my-4 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700"><AlertTriangle size={16} className="shrink-0 text-slate-400" />{tr("failedCapturesTitle")} ({failed.length})</h2>
                {failed.length ? <ul className="mt-2 divide-y divide-slate-200">
                  {(showAllFailures ? failed : failed.slice(0, 3)).map((m) => (
                    <li key={m.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-semibold text-slate-900">{m.title}</p>
                        <p className="mt-1 text-xs text-slate-600">{m.source} · {fmtDateFull(m.date)} · {m.timeStart} · {tr("noCompletedReport")}</p>
                        <p className="mt-1 max-w-prose text-sm leading-relaxed text-slate-700">{captureFailureMessage(m.error, { hasRecording: !!m.savedRecording, lang: CUR_LANG })}</p>
                      </div>
                      {m.savedRecording && <a href={m.savedRecording} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 self-start rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 transition hover:border-violet-400 hover:text-violet-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"><Play size={15} />{tr("savedRecording")}</a>}
                    </li>
                  ))}
                </ul> : <p className="py-8 text-center text-sm text-slate-500">{tr("noFailedCapturesMatch")}</p>}
                {failed.length > 3 && <button onClick={() => setShowAllFailures(value => !value)} aria-expanded={showAllFailures} className="min-h-11 rounded-lg px-2 py-2 text-sm font-semibold text-slate-600 underline underline-offset-4 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600">{showAllFailures ? tr("showFewerFailures") : tf("showAllFailures", { n: failed.length })}</button>}
              </section>
            )}
            {/* Select all — right under the search/filters row */}
            {filtered.length > 0 && (
              <div className="mb-1 flex items-center gap-3">
                <button onClick={toggleAll} className="flex items-center gap-1.5 text-[13px] font-medium text-slate-600 transition hover:text-violet-700">
                  <span className={"flex h-4 w-4 items-center justify-center rounded border " + (allSelected ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 text-transparent")}><Check size={11} /></span>
                  {allSelected ? tr("deselectAll") : tr("selectAll2")}
                </button>
                {sel.size > 0 && <span className="text-[12px] font-semibold text-violet-600">{tf("nSelected", { n: sel.size })}</span>}
              </div>
            )}

            {fType !== "failed" && (showAnalytics ? (
              <AnalyticsPanel meetings={selectedMeetings} onOpen={onOpen} onClose={() => setShowAnalytics(false)} />
            ) : (
            <div className="mt-4 overflow-hidden">
              <div className="grid grid-cols-[1.4fr_1fr_0.9fr_0.8fr_0.5fr_40px] items-center border-b border-slate-200 px-3 pb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-400">
                <div className="flex items-center gap-6"><span>{t("source")}</span><span>{t("report")}</span></div>
                <button onClick={() => setSortDir((s) => (s === "desc" ? "asc" : "desc"))}
                  title={sortDir === "desc" ? "Newest first - click for oldest first" : "Oldest first - click for newest first"}
                  className="flex items-center gap-1 uppercase hover:text-violet-600">
                  {t("dateTime")} <ArrowDown size={12} className={"transition-transform " + (sortDir === "asc" ? "rotate-180" : "")} />
                </button>
                <div>{t("folders")}</div>
                <div>{tr("participants2")}</div>
                <div>{t("owner")}</div>
                <div></div>
              </div>

              {groups.map((g) => (
                <div key={g.label}>
                  <div className="bg-slate-50/70 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t(BUCKET_TKEY[g.label] || "today")}</div>
                  {g.items.map((m) => (
                    <div key={m.id} onClick={() => onOpen(m.id)} role="button" tabIndex={0}
                      className="grid w-full cursor-pointer grid-cols-[1.4fr_1fr_0.9fr_0.8fr_0.5fr_40px] items-center border-b border-slate-100 px-3 py-3 text-left transition hover:bg-violet-50/40">
                      <div className="flex min-w-0 items-center gap-3">
                        <button onClick={(e) => { e.stopPropagation(); toggleSel(m.id); }} title="Select" className={"flex h-5 w-5 shrink-0 items-center justify-center rounded border transition " + (sel.has(m.id) ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 text-transparent hover:border-violet-400")}><Check size={13} /></button>
                        <VideoThumb src={m.video} source={m.source} size={44} at={m.coverAt} poster={m.cover_url} />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-slate-800">{m.title}</div>
                          <div className="mt-1 flex items-center gap-2">
                            <PeoplePopover meeting={m} emailBook={emailBook} />
                            {m.real && m.status && m.status !== "done" ? <StatusBadge status={m.status} captureMode={m.captureMode} /> : (
                              <>
                                <ScoreChip value={m.scores.overall} />
                                <MeetingDuration meeting={m} />
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="leading-tight">
                        <div className="text-[13px] text-slate-700">{fmtDateFull(m.date)}</div>
                        <div className="text-[12px] text-slate-400">{m.timeStart} - {m.timeEnd}</div>
                      </div>
                      <div>
                        <FolderPicker meeting={m} folders={companyFolders || allFolders} manual={!!companyFolders} onSave={saveFolders} onCreate={createFolder} />
                      </div>
                      <ParticipantsCell meeting={m} emailBook={emailBook} />
                      <div>
                        {(() => {
                          // Owner = the connected Google user (responsible for the subscription).
                          const ownerName = user?.name || user?.email || "You";
                          return (
                            <span className="group relative inline-flex">
                              <Avatar name={ownerName} email={user?.email} picture={user?.picture} size={28} />
                              <span className="pointer-events-none absolute bottom-full left-1/2 z-50 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-lg transition group-hover:opacity-100">{ownerName}</span>
                            </span>
                          );
                        })()}
                      </div>
                      <RowMenu onShare={() => onOpen(m.id, { share: true })} onDownload={canDownload ? () => downloadMeeting(m) : null} onRename={() => { setRenaming(m); setRenameVal(m.title); }} onDelete={() => setDeleting(m)} />
                    </div>
                  ))}
                </div>
              ))}
              {!filtered.length && <div className="py-16 text-center text-sm text-slate-400">{fType === "processing" ? (q ? tf("noIncompleteMatch", { q }) : tr("noMeetingsInProgress")) : (q ? tf("noReportsMatch", { q }) : tr("noReportsYet2"))}</div>}
            </div>
            ))}
          </>
      </div>

      {renaming && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={() => setRenaming(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3 text-base font-bold text-slate-900">Rename Report</h3>
            <input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submitRename()} autoFocus className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setRenaming(null)} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={submitRename} disabled={!renameVal.trim()} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:bg-slate-200 disabled:text-slate-400">Save</button>
            </div>
          </div>
        </div>
      )}
      {deleting && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={() => { if (!deleteBusy) setDeleting(null); }}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex items-center gap-2"><span className="flex h-9 w-9 items-center justify-center rounded-full bg-rose-50 text-rose-600"><Trash2 size={18} /></span><h3 className="text-base font-bold text-slate-900">Delete Report</h3></div>
            <p className="text-[13px] leading-relaxed text-slate-500">{tf("deleteReportConfirm", { title: deleting.title })}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button disabled={deleteBusy} onClick={() => setDeleting(null)} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60">Cancel</button>
              <button disabled={deleteBusy} onClick={confirmDelete} className="rounded-lg bg-rose-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-rose-500 disabled:opacity-60">{deleteBusy ? (CUR_LANG === "es" ? "Solicitando…" : "Requesting…") : tr("deleteReport")}</button>
            </div>
          </div>
        </div>
      )}
      {bulkDoc && <DocModal canDownload={canDownload} doc={bulkDoc.doc} meta={bulkDoc.meta} onClose={() => setBulkDoc(null)} onRegenerate={() => genBulkDoc(true)} regenerating={bulkBusy === "doc"} />}
      {bulkDeck && <SlidesModal deck={bulkDeck.deck} theme={bulkDeck.theme} imgUrls={bulkDeck.imgUrls} meta={bulkDeck.meta} onClose={() => setBulkDeck(null)} onRegenerate={() => genBulkDeck(true)} regenerating={bulkBusy === "deck"} />}
    </>
  );
}

/* ============================ PLACEHOLDER ========================== */
function Placeholder({ section, onReports, t }) {
  const Icon = section?.icon || ClipboardList;
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-violet-50 text-violet-500"><Icon size={26} /></div>
      <h2 className="text-xl font-bold text-slate-800">{section ? t(section.tkey) : ""}</h2>
      <p className="mt-1 max-w-md text-sm text-slate-500">
        {tr("sectionComingSoon")}
      </p>
      <button onClick={onReports} className="mt-5 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">{tr("goToReports")}</button>
    </div>
  );
}

/* ===================== CREATE WORKSPACE (Add People) =============== */
function Toggle({ on, onChange }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className={"relative h-6 w-11 shrink-0 rounded-full transition " + (on ? "bg-violet-600" : "bg-slate-200")}>
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " + (on ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

function CreateWorkspace({ onCancel, onDone }) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [invites, setInvites] = useState([{ email: "", role: "Member" }]);
  const [perms, setPerms] = useState({ viewMetrics: true, shareDefault: false, approveJoin: true });
  const total = 5;
  const canNext = step === 1 ? !!(name.trim() && agreed) : true;
  const back = () => (step === 1 ? onCancel() : setStep(step - 1));
  const next = () => (step >= total ? onDone() : setStep(step + 1));

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3">
        <button onClick={onCancel}><ChevronLeft size={18} className="text-slate-400" /></button>
        <h1 className="text-lg font-bold text-slate-900">Create Workspace</h1>
      </div>

      <div className="mx-auto max-w-2xl px-6 py-10">
        <div className="mb-6 flex items-center gap-3 text-sm text-slate-500">
          <button onClick={back} className="text-slate-400 hover:text-slate-700"><ArrowLeft size={18} /></button>
          <span className="h-4 w-px bg-slate-200" /> Step {step} of {total}
        </div>

        {step === 1 && (
          <>
            <h2 className="text-3xl font-bold text-slate-900">Create a Workspace</h2>
            <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-slate-500">Workspaces allow companies to build holistic views of meeting metrics, and allow for custom permissions across teams and individuals.</p>
            <label className="mt-7 block text-sm font-medium text-slate-600">Name your new organization</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your workspace name, e.g., Acme Inc..."
              className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-violet-400" />
            <button onClick={() => setAgreed(!agreed)} className="mt-5 flex items-center gap-2.5 text-left text-sm text-slate-600">
              <span className={"flex h-5 w-5 shrink-0 items-center justify-center rounded border " + (agreed ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white")}>{agreed && <Check size={13} />}</span>
              <span>I have read and agree to the <span className="font-medium text-violet-600">Data Processing Agreement</span></span>
            </button>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="text-3xl font-bold text-slate-900">Invite your team</h2>
            <p className="mt-3 text-[15px] text-slate-500">Add the people you want in this workspace. You can skip and do this later.</p>
            <div className="mt-6 space-y-3">
              {invites.map((iv, i) => (
                <div key={i} className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Mail size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
                    <input value={iv.email} onChange={(e) => setInvites(invites.map((x, j) => j === i ? { ...x, email: e.target.value } : x))} placeholder="name@company.com"
                      className="w-full rounded-lg border border-slate-200 py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet-400" />
                  </div>
                  <select value={iv.role} onChange={(e) => setInvites(invites.map((x, j) => j === i ? { ...x, role: e.target.value } : x))}
                    className="rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-600 outline-none">
                    <option>Member</option><option>Admin</option><option>Viewer</option>
                  </select>
                  {invites.length > 1 && <button onClick={() => setInvites(invites.filter((_, j) => j !== i))} className="text-slate-300 hover:text-rose-500"><Trash2 size={16} /></button>}
                </div>
              ))}
            </div>
            <button onClick={() => setInvites([...invites, { email: "", role: "Member" }])} className="mt-3 flex items-center gap-1.5 text-sm font-medium text-violet-600 hover:text-violet-800"><Plus size={15} /> Add another</button>
          </>
        )}

        {step === 3 && (
          <>
            <h2 className="text-3xl font-bold text-slate-900">Set permissions</h2>
            <p className="mt-3 text-[15px] text-slate-500">Choose the defaults for this workspace. You can change these anytime.</p>
            <div className="mt-6 space-y-3">
              {[
                { k: "viewMetrics", label: "Allow members to view team metrics", desc: "Everyone can see aggregated meeting metrics." },
                { k: "shareDefault", label: "Share reports by default", desc: "New reports are shared with the workspace automatically." },
                { k: "approveJoin", label: "Require approval to join", desc: "Admins must approve new members." },
              ].map((p) => (
                <div key={p.k} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
                  <div className="pr-4"><div className="text-sm font-medium text-slate-700">{p.label}</div><div className="text-xs text-slate-400">{p.desc}</div></div>
                  <Toggle on={perms[p.k]} onChange={(v) => setPerms({ ...perms, [p.k]: v })} />
                </div>
              ))}
            </div>
          </>
        )}

        {step === 4 && (
          <>
            <h2 className="text-3xl font-bold text-slate-900">Connect a calendar</h2>
            <p className="mt-3 text-[15px] text-slate-500">Connect a calendar so Octomeet can auto-join your meetings. Optional.</p>
            <div className="mt-6 grid gap-3 sm:grid-cols-2">
              {[{ label: "Google Calendar", brand: "googleCalendar" }, { label: "Outlook Calendar", brand: "outlook" }].map((c) => (
                <button key={c.label} onClick={() => toast("Connecting " + c.label + "…")} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-violet-300">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white"><BrandIcon name={c.brand} size={20} /></div>
                  <div><div className="text-sm font-medium text-slate-700">{c.label}</div><div className="text-xs text-slate-400">Connect</div></div>
                </button>
              ))}
            </div>
          </>
        )}

        {step === 5 && (
          <>
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-500"><Check size={24} /></div>
            <h2 className="mt-4 text-3xl font-bold text-slate-900">You're all set</h2>
            <p className="mt-3 text-[15px] text-slate-500">Review your workspace before finishing.</p>
            <div className="mt-6 space-y-2 rounded-xl border border-slate-200 bg-white p-5 text-sm">
              <div className="flex justify-between"><span className="text-slate-400">Workspace</span><span className="font-medium text-slate-700">{name || "-"}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Invites</span><span className="font-medium text-slate-700">{invites.filter((i) => i.email.trim()).length}</span></div>
              <div className="flex justify-between"><span className="text-slate-400">Share by default</span><span className="font-medium text-slate-700">{perms.shareDefault ? "On" : "Off"}</span></div>
            </div>
          </>
        )}

        <div className="mt-8 flex items-center gap-3">
          <button onClick={next} disabled={!canNext}
            className={"rounded-lg px-5 py-2.5 text-sm font-semibold transition " + (canNext ? "bg-violet-600 text-white hover:bg-violet-500" : "cursor-not-allowed bg-slate-200 text-slate-400")}>
            {step >= total ? "Finish" : "Next Step"}
          </button>
          <button onClick={onCancel} className="rounded-lg px-4 py-2.5 text-sm font-medium text-violet-600 hover:bg-violet-50">Cancel</button>
        </div>
      </div>
    </div>
  );
}

/* ===================== shared section header (ask bar) ============ */
function SectionTop({ title, onAsk, right }) {
  const [ask, setAsk] = useState("");
  return (
    <div className="border-b border-slate-200 bg-white px-6 pt-3 pb-3">
      <div className="mb-3 flex items-center gap-2">
        <ChevronLeft size={18} className="text-slate-400" />
        <h1 className="text-lg font-bold text-slate-900">{title}</h1>
      </div>
      <div className="flex items-center gap-3">
        <form onSubmit={(e) => { e.preventDefault(); if (ask.trim()) onAsk(ask.trim()); }}
          className="flex flex-1 items-center gap-2 rounded-xl border border-slate-200 bg-white shadow-sm px-3 py-2 focus-within:border-violet-400">
          <button type="button" className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-slate-400"><Globe size={15} /><ChevronDown size={13} /></button>
          <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="Ask Octo anything..." className="flex-1 bg-transparent text-sm outline-none placeholder:text-slate-400" />
          <button type="submit" disabled={!ask.trim()} className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-600 text-white transition hover:bg-violet-500 disabled:opacity-40"><Send size={15} /></button>
        </form>
        {right}
      </div>
    </div>
  );
}

/* ============================ FOLDERS ============================= */
const FOLDERS_KEY = "octomeet:folders:v1";
const FOLDER_DESCS = {
  "Partnership Alignment": "Discussions aimed at strengthening collaboration and alignment with partners.",
  "Job Interview": "Interviews evaluating candidates for open roles.",
  "One-on-One": "Two-person meetings for feedback, mentorship, or alignment.",
  "Sales Call": "Conversations with prospects focused on pitching or selling.",
  "Meetings": "Your recorded meetings.",
};
function FoldersView({ onAsk, meetings, onOpenFolder, onOpenCompanyFolder, onManageFolders, user }) {
  if (user?.org?.folderMode === "manual") return <CompanyFoldersView onAsk={onAsk} onOpen={onOpenCompanyFolder} onManage={onManageFolders} user={user} />;
  return <PersonalFoldersView onAsk={onAsk} meetings={meetings} onOpenFolder={onOpenFolder} user={user} />;
}

// Company in manual folder mode: the folders the company assigned to this person's teams (all of them for admins).
// Opening one lists every meeting filed there that this person may read, colleagues' included.
function CompanyFoldersView({ onAsk, onOpen, onManage, user }) {
  const folders = user?.org?.myFolders || [];
  return (
    <>
      <SectionTop title={tr("folders")} onAsk={onAsk} />
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-[13px] text-slate-500"><FolderLock size={14} className="text-violet-500" /> {tr("companyFoldersNote")}</p>
          {user?.org?.isAdmin && <button onClick={onManage} className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-semibold text-slate-700 transition hover:bg-slate-50"><Building2 size={14} /> {tr("orgAdmin")}</button>}
        </div>
        {!folders.length && <div className="py-16 text-center text-sm text-slate-400">{tr("oaNoFoldersYet")}</div>}
        {folders.map((f) => (
          <button key={f.id} onClick={() => onOpen && onOpen(f)} className="flex w-full items-center gap-3 border-b border-slate-100 px-3 py-3.5 text-left transition hover:bg-violet-50/40">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-500"><Folder size={18} /></div>
            <div className="min-w-0 flex-1 text-sm font-semibold text-slate-800">{f.name}</div>
            <ChevronRight size={15} className="text-slate-300" />
          </button>
        ))}
      </div>
    </>
  );
}

function PersonalFoldersView({ onAsk, meetings, onOpenFolder, user }) {
  const [q, setQ] = useState("");
  const [custom, setCustom] = useState([]);
  useEffect(() => { (async () => setCustom((await store.get(FOLDERS_KEY, [])) || []))(); }, []);

  const counts = {}; const lastDate = {};
  (meetings || []).forEach((m) => { const f = m.folder || "Meetings"; counts[f] = (counts[f] || 0) + 1; if (!lastDate[f] || m.date > lastDate[f]) lastDate[f] = m.date; });
  const names = [...new Set([...Object.keys(counts), ...custom])];
  const folders = names.map((name) => ({ name, reports: counts[name] || 0, date: lastDate[name] || "", desc: FOLDER_DESCS[name] || "Custom folder." }))
    .filter((f) => !q || f.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.reports - a.reports);

  const newFolder = async () => {
    const name = window.prompt("New folder name");
    if (!name || !name.trim()) return;
    const n = name.trim();
    const next = [...new Set([...custom, n])];
    setCustom(next); await store.set(FOLDERS_KEY, next);
    toast("Folder created: " + n);
  };
  return (
    <>
      <SectionTop title="Folders" onAsk={onAsk} />
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by folder title..." className="w-64 rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-[13px] outline-none focus:border-violet-400" />
            </div>
          </div>
          <button onClick={newFolder} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-violet-500"><FolderPlus size={15} /> New Folder</button>
        </div>
        <div className="grid grid-cols-[1fr_120px_90px_140px] items-center border-b border-slate-200 px-3 pb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-400">
          <div>Folder</div><div>Members</div><div>Reports</div><div>Last Updated</div>
        </div>
        {folders.map((f) => (
          <button key={f.name} onClick={() => onOpenFolder && onOpenFolder(f.name)} className="grid w-full grid-cols-[1fr_120px_90px_140px] items-center border-b border-slate-100 px-3 py-3.5 text-left transition hover:bg-violet-50/40">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-500"><Folder size={18} /></div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">{f.name}</div>
                <div className="truncate text-[12px] text-slate-500">{f.desc}</div>
              </div>
            </div>
            <div><Avatar name={user?.name || user?.email || "You"} email={user?.email} picture={user?.picture} size={28} /></div>
            <div className="text-sm text-slate-600">{f.reports}</div>
            <div className="text-[13px] text-slate-500">{f.date ? fmtDateFull(f.date) : "-"}</div>
          </button>
        ))}
        {!folders.length && <div className="py-16 text-center text-sm text-slate-400">No folders yet. Create one with “New Folder”.</div>}
      </div>
    </>
  );
}

/* ============================ CALENDAR ============================ */
function calendarBotUnavailable(reason) {
  const zoomMessage = zoomSkipText(reason) || zoomCaptureErrorMessage(reason, CUR_LANG);
  if (zoomMessage) return zoomMessage;
  return ({ platform_disabled: "Bot not enabled for this platform", no_meeting_link: "No meeting link", invalid_meeting_url: "Meeting link not supported", bot_backend_unavailable: "Bot service unavailable", event_unavailable: "Invitation unavailable" })[reason] || "Bot availability not confirmed";
}
// Google-Calendar-style month grid. Each day cell shows its meetings as colored chips: a recorded
// meeting shows its score (colored by value), a scheduled one shows violet, live=red, processing=amber.
// Clicking a chip bubbles the event up for the detail popover (toggle / view report / join).
function MonthCalendar({ cursor, setCursor, byDay, onPick }) {
  const y = cursor.getFullYear(), mo = cursor.getMonth();
  const monthLabel = new Date(y, mo, 1).toLocaleDateString(LOC(), { month: "long", year: "numeric" });
  const startDow = new Date(y, mo, 1).getDay(); // 0 = Sunday (Google Calendar default)
  const daysInMonth = new Date(y, mo + 1, 0).getDate();
  const prevDays = new Date(y, mo, 0).getDate();
  const p2 = (n) => String(n).padStart(2, "0");
  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push({ day: prevDays - startDow + 1 + i, out: true });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ day: d, ymd: `${y}-${p2(mo + 1)}-${p2(d)}` });
  let t = 1; while (cells.length % 7) cells.push({ day: t++, out: true });
  const weekdays = [...Array(7)].map((_, i) => new Date(2024, 5, 2 + i).toLocaleDateString(LOC(), { weekday: "short" })); // 2024-06-02 = Sunday
  const shift = (n) => setCursor(new Date(y, mo + n, 1));
  const chipStyle = (ev) => {
    const m = ev.mtg;
    if (m && m.status === "done") return { bg: scoreColor(m.scores.engagement || m.scores.overall), fg: "#fff" };
    if (m && (m.status === "recording" || (m.status === "in_call" && m.captureMode !== "zoom_rtms"))) return { bg: "#F43F5E", fg: "#fff" };
    if (m && m.status === "processing") return { bg: "#F59E0B", fg: "#fff" };
    if (m && (m.status === "skipped" || m.status === "error")) return { bg: "#EEF0F4", fg: "#6B7280" };
    return { bg: "#EDE9FE", fg: "#6D28D9" }; // scheduled / upcoming
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
        <div className="flex items-center gap-1">
          <button onClick={() => shift(-1)} title="Previous month" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ChevronLeft size={18} /></button>
          <button onClick={() => setCursor(new Date())} className="rounded-lg border border-slate-200 px-3 py-1 text-[13px] font-semibold text-slate-600 hover:bg-slate-50">Today</button>
          <button onClick={() => shift(1)} title="Next month" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"><ChevronRight size={18} /></button>
        </div>
        <h3 className="text-lg font-bold text-slate-900">{monthLabel}</h3>
        <div className="w-[112px]" />
      </div>
      <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
        {weekdays.map((w, i) => <div key={i} className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-400">{w}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((c, i) => {
          const evs = (c.ymd && byDay[c.ymd]) || [];
          const isToday = c.ymd === REF_TODAY;
          return (
            <div key={i} className={"min-h-[116px] border-b border-r border-slate-100 p-1.5 " + (c.out ? "bg-slate-50/40" : "")}>
              <div className={"mb-1 flex h-6 w-6 items-center justify-center rounded-full text-[12px] " + (isToday ? "bg-violet-600 font-bold text-white" : c.out ? "text-slate-300" : "text-slate-500")}>{c.day}</div>
              <div className="space-y-1">
                {evs.slice(0, 4).map((ev, j) => { const st = chipStyle(ev); return (
                  <button key={j} onClick={() => onPick(ev)} className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-left text-[11px] font-medium leading-tight transition hover:brightness-95" style={{ background: st.bg, color: st.fg }}>
                    {ev.mtg && ev.mtg.status === "done" && <span className="shrink-0 font-bold">{ev.mtg.scores.engagement || ev.mtg.scores.overall}</span>}
                    <span className="truncate">{ev.timeLabel ? ev.timeLabel.replace(/\s?[AP]M/i, "") + " " : ""}{ev.title}</span>
                  </button>
                ); })}
                {evs.length > 4 && <div className="px-1.5 text-[11px] font-medium text-slate-400">+{evs.length - 4} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
export function CalendarView({ onAsk, initialTab, meetings, onOpen, user }) {
  const [tab, setTab] = useState(initialTab || "month");
  const [cursor, setCursor] = useState(() => new Date()); // viewed month
  const [pick, setPick] = useState(null); // event clicked in the grid -> detail popover
  const [realEvents, setRealEvents] = useState(null);
  const [armed, setArmed] = useState({});
  const [arming, setArming] = useState({});
  const [eventsError, setEventsError] = useState(false);
  const [autoJoin, setAutoJoin] = useState(true);
  const [recallConnected, setRecallConnected] = useState(false);
  const calendarLoadId = useRef(0);
  const loadEvents = async () => {
    const requestId = ++calendarLoadId.current;
    try {
      const r = await fetch("/api/calendar/events"); const d = await r.json();
      if (!r.ok || !Array.isArray(d.events)) throw new Error("calendar_unavailable");
      if (requestId !== calendarLoadId.current) return;
      setRealEvents(d.events); setEventsError(false);
    } catch { if (requestId === calendarLoadId.current) setEventsError(true); }
  };
  useEffect(() => {
    (async () => {
      await loadEvents();
      let on = true;
      try { const s = await fetch("/api/settings"); if (s.ok) { const sd = await s.json(); on = sd.auto_join !== false; setAutoJoin(on); setRecallConnected(!!sd.recall_connected); } } catch (e) { /* default on */ }
      // Opening the Calendar immediately arms any new meetings (real-time auto-join).
      if (on) {
        try { const a = await fetch("/api/calendar/arm-all", { method: "POST" }); if (a.ok) { const ad = await a.json(); if (ad.armed > 0) { toast(`OctoMeet armed ${ad.armed} meeting${ad.armed > 1 ? "s" : ""} 🗓️`); await loadEvents(); } } } catch (e) { /* ignore */ }
      }
    })();
  }, []);
  useEffect(() => {
    // Zoom grants and stream reception arrive after preparation; keep the visible state current.
    const timer = setInterval(() => {
      if (!document.hidden && !Object.values(arming).some(Boolean)) loadEvents();
    }, 15000);
    return () => { clearInterval(timer); calendarLoadId.current++; };
  }, [arming]);
  // Cross-reference: calendar event id -> the processed meeting (status, score, report).
  const byEvent = {};
  (meetings || []).forEach((m) => { if (m.calendarEventId) byEvent[m.calendarEventId] = m; });

  const startBot = async (url, title, joinAt, calendarEventId) => {
    if (!url) { toast("This event has no meeting link"); return false; }
    try { url = parseMeetingUrl(url).url; }
    catch (error) { toast(botStartError({ error: error.code })); return false; }
    const future = joinAt && new Date(joinAt).getTime() > Date.now() + 30 * 1000;
    toast(future ? "Scheduling OctoMeet…" : "Preparing OctoMeet for the meeting…");
    try {
      const r = await fetch("/api/recall/start-bot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingUrl: url, title, joinAt, calendarEventId, botName: notetakerName() }) });
      const d = await r.json();
      const accepted = dispatchAccepted(r, d);
      toast(accepted ? captureDispatchMessage(d, { future, lang: CUR_LANG }) : botStartError(d));
      return accepted ? d : false;
    } catch (e) { toast(botStartError({ error: "bot_backend_unavailable" })); return false; }
  };
  const arm = async (e, key, val) => {
    if (arming[key] || (val && e.botAvailable !== true)) return;
    setArming(s => ({ ...s, [key]: true }));
    try {
      let result;
      if (e.eventId) {
        const r = await fetch("/api/event-bot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId: e.eventId, enable: val }) });
        const d = await r.json();
        if (!r.ok || d.ok !== true || d.enabled !== val) {
          toast(val ? botStartError({ error: d.detail || d.error }) : "Could not turn off OctoMeet. Try again.");
          return;
        }
        result = d;
        calendarLoadId.current++;
        // The server acknowledgement confirms preparation, not the receipt of media.
        setRealEvents(events => events && events.map(event => event.id !== e.eventId ? event : {
          ...event, botEnabled: val, botStatus: val ? (d.status || "scheduled") : "skipped",
          captureMode: d.mode === "zoom_rtms" ? d.mode : (d.captureMode || event.captureMode),
          awaitingAuthorization: val && d.awaitingAuthorization === true,
        }));
      } else {
        if (!val || !(result = await startBot(e.url, e.name, e.startIso, e.eventId))) return;
        setArmed(s => ({ ...s, [key]: val }));
      }
      // Only an acknowledged operation changes the toggle; stale browser storage is not bot state.
      toast(val ? (meetingCaptureMode(result) === "zoom_rtms" ? captureDispatchMessage(result, { lang: CUR_LANG }) : "OctoMeet is scheduled for this meeting 🗓️") : (CUR_LANG === "es" ? "OctoMeet quedó desactivado para esta reunión." : "OctoMeet is off for this meeting."));
    } catch { toast(val ? botStartError({ error: "bot_backend_unavailable" }) : "Could not turn off OctoMeet. Try again."); }
    finally { setArming(s => ({ ...s, [key]: false })); }
  };
  const toggleAutoJoin = async (val) => {
    setAutoJoin(val);
    try { await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ auto_join: val }) }); } catch (e) { /* ignore */ }
    if (val) {
      toast("Auto-join ON - arming your meetings…");
      fetch("/api/calendar/arm-all", { method: "POST" }).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && d.armed > 0) { toast(`OctoMeet prepared ${d.armed} meeting${d.armed > 1 ? "s" : ""} 🗓️`); loadEvents(); } }).catch(() => {});
    } else toast("Auto-join OFF - toggle meetings individually.");
  };
  const links = [{ m: 15 }, { m: 30 }, { m: 60 }, { m: 90 }];
  const fmtEv = (iso) => {
    try { const d = new Date(iso); return { date: d.toLocaleDateString(LOC(), { weekday: "short", month: "short", day: "numeric" }), time: d.toLocaleTimeString(LOC(), { hour: "numeric", minute: "2-digit" }) }; }
    catch { return { date: iso, time: "" }; }
  };
  const totalTime = (startIso, endIso, guests) => {
    try {
      const mins = Math.round((new Date(endIso) - new Date(startIso)) / 60000);
      if (!mins || mins < 0) return null;
      const g = Math.max(1, guests || 1);
      const each = mins >= 60 ? `${Math.round((mins / 60) * 10) / 10} hr` : `${mins} min`;
      const totMin = mins * g;
      const tot = totMin >= 60 ? `${Math.round((totMin / 60) * 10) / 10} hours` : `${totMin} minutes`;
      return `${each} × ${g} guest${g > 1 ? "s" : ""} = ${tot} total time`;
    } catch { return null; }
  };
  const display = (realEvents || []).map((e) => { const s = fmtEv(e.start); const en = fmtEv(e.end); return { ...e, name: e.title, ppl: e.attendees, date: s.date, time: `${s.time} - ${en.time}`, url: e.meetingUrl, startIso: e.start, endIso: e.end, eventId: e.id }; });
  const botState = (e, key) => {
    const available = !eventsError && e?.botAvailable === true;
    const enabled = available && (armed[key] ?? e?.botEnabled === true);
    const pending = available && armed[key] == null && e?.autoJoinEligible && autoJoin && !["skipped", "error", "done", "processing"].includes(e?.botStatus);
    const isRtms = meetingCaptureMode(e) === "zoom_rtms";
    return { available, enabled, label: arming[key] ? "Updating…" : !available ? calendarBotUnavailable(eventsError ? null : e?.botUnavailableReason) : enabled ? (isRtms ? zoomAuthorizationLabel(CUR_LANG) : "Bot scheduled") : pending ? (isRtms ? (CUR_LANG === "es" ? "Pendiente de preparación" : "Pending preparation") : "Pending auto-join") : "Off" };
  };

  // Unified event list for the month grid: recorded meetings (past + scheduled, with scores) merged
  // with upcoming Google Calendar events (which carry the join URL). Deduped by calendar event id.
  const byDay = useMemo(() => {
    const map = {}, seen = new Set();
    const push = (ymd, ev) => { if (!ymd) return; (map[ymd] = map[ymd] || []).push(ev); };
    (meetings || []).filter((m) => m.real && m.date).forEach((m) => {
      if (m.status === "skipped" || m.status === "error") return;
      if (m.calendarEventId) seen.add(m.calendarEventId);
      push(m.date, { title: m.title, timeLabel: m.timeStart || "", ppl: (m.participants || []).length || (m.attendees || []).length, url: m.meeting_url || null, mtg: m, eventId: m.calendarEventId, startIso: null, endIso: null });
    });
    (realEvents || []).forEach((e) => {
      if (e.id && seen.has(e.id)) return;
      push(localDateISO(e.start), { title: e.title, timeLabel: fmtEv(e.start).time, ppl: e.attendees, url: e.meetingUrl, mtg: e.id ? byEvent[e.id] : null, eventId: e.id, startIso: e.start, endIso: e.end });
    });
    Object.values(map).forEach((a) => a.sort((x, y) => String(x.timeLabel).localeCompare(String(y.timeLabel))));
    return map;
  }, [meetings, realEvents]);

  // The detail popover reads live status from byEvent (fresh) and computes the armed state.
  const pickMtg = pick && pick.eventId ? (byEvent[pick.eventId] || pick.mtg) : (pick && pick.mtg);
  const pickKey = pick && (pick.eventId || (pick.title + "|" + pick.timeLabel));
  const pickEvent = pick && (display.find(e => e.eventId === pick.eventId) || {});
  const pickState = botState(pickEvent, pickKey);
  const pickStatus = pickEvent?.botStatus || pickMtg?.status;
  const pickCaptureMode = pickEvent?.captureMode || pickMtg?.captureMode;

  return (
    <>
      <SectionTop title="Calendar" onAsk={onAsk} right={<button onClick={() => toast(tr("schedulingSoon"))} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-violet-500"><Link2 size={15} /> Scheduling Link</button>} />
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mb-5 flex items-center gap-5 border-b border-slate-200">
          {[{ k: "month", l: "Calendar" }, { k: "upcoming", l: "List" }, { k: "schedule", l: "Schedule" }, { k: "scheduling", l: "Scheduling" }].map((tb) => (
            <button key={tb.k} onClick={() => setTab(tb.k)} className={"border-b-2 pb-2.5 text-sm font-semibold transition " + (tab === tb.k ? "border-violet-600 text-violet-700" : "border-transparent text-slate-500 hover:text-slate-700")}>{tb.l}</button>
          ))}
        </div>

        {(tab === "month" || tab === "upcoming") && eventsError && <div role="alert" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-slate-700">Could not load your calendar or confirm bot status. <button className="font-semibold underline" onClick={loadEvents}>Retry</button></div>}
        {(tab === "month" || tab === "upcoming") && realEvents === null && !eventsError && <div role="status" className="mb-4 text-sm text-slate-500">Loading your calendar…</div>}

        {tab === "month" ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-violet-100 bg-violet-50/60 px-4 py-3">
              <OctoLogo size={22} />
              <div className="flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">Auto-join your meetings {recallConnected && autoJoin && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Calendar connected</span>}</div>
                <div className="text-[12px] text-slate-500">Automatically schedule OctoMeet for supported meetings you organize or are invited to in your connected Google Calendar.</div>
              </div>
              <CalToggle on={autoJoin} onChange={toggleAutoJoin} />
            </div>
            <MonthCalendar cursor={cursor} setCursor={setCursor} byDay={byDay} onPick={setPick} />
            <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: "#EDE9FE" }} /> Upcoming · click to check bot status</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: "#16A34A" }} /> Recorded (shows score)</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: "#F43F5E" }} /> Recording now</span>
              <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded" style={{ background: "#F59E0B" }} /> Processing</span>
            </div>
          </>
        ) : tab === "upcoming" ? (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-violet-100 bg-violet-50/60 px-4 py-3">
              <OctoLogo size={22} />
              <div className="flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">Auto-join your meetings {recallConnected && autoJoin && <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Calendar connected</span>}</div>
                <div className="text-[12px] text-slate-500">Automatically schedule OctoMeet for supported meetings you organize or are invited to in your connected Google Calendar.</div>
              </div>
              <CalToggle on={autoJoin} onChange={toggleAutoJoin} />
            </div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex gap-2"><FilterBtn label="Has video conferencing" /></div>
              <span className="flex items-center gap-2 text-[13px] text-slate-400"><RefreshCw size={13} /> {display.length} event{display.length === 1 ? "" : "s"} · your Google Calendar</span>
            </div>
            <div className="hidden sm:grid grid-cols-[1.7fr_1fr_1.2fr_90px] items-center border-b border-slate-200 px-3 pb-2 text-[12px] font-semibold uppercase tracking-wide text-slate-400">
              <div>Meeting</div><div>Date &amp; Time</div><div>OctoMeet</div><div>Join</div>
            </div>
            {display.map((e, i) => {
              const key = e.eventId || (e.name + "|" + e.date);
              const mtg = e.eventId ? byEvent[e.eventId] : null;
              const state = botState(e, key);
              const status = e.botStatus || mtg?.status;
              const captureMode = e.captureMode || mtg?.captureMode;
              const locked = ["done", "processing", "recording"].includes(status) || (status === "in_call" && captureMode !== "zoom_rtms");
              const tt = e.startIso ? totalTime(e.startIso, e.endIso, e.ppl) : null;
              return (
                <div key={i} data-calendar-event={e.eventId} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[1.7fr_1fr_1.2fr_90px] gap-3 sm:gap-0 items-center border-b border-slate-100 px-3 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white shadow-sm"><Video size={18} className="text-emerald-500" /></div>
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-800">{e.name}</div>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-slate-400"><Users size={12} /> {tt || `${e.ppl} guests`}</div>
                    </div>
                  </div>
                  <div className="leading-tight"><div className="text-[13px] text-slate-700">{e.date}</div><div className="text-[12px] text-slate-400">{e.time}</div></div>
                  <div>
                    {mtg && mtg.status === "done" ? (
                      <button onClick={() => onOpen(mtg.id)} className="flex items-center gap-2 text-left">
                        <span className="flex h-7 items-center rounded-md px-2 text-[12px] font-bold text-white" style={{ background: scoreColor(mtg.scores.engagement || mtg.scores.overall) }}>{mtg.scores.engagement || mtg.scores.overall}</span>
                        <span className="text-[12px] font-semibold text-violet-600 hover:text-violet-800">View report ↗</span>
                      </button>
                    ) : status && ["joining", "in_call", "recording", "processing", "done"].includes(status) && (state.available || locked) ? (
                      <StatusBadge status={status} captureMode={captureMode} />
                    ) : (
                      <span role="status" className={"text-[12px] " + (state.enabled ? "font-medium text-emerald-600" : "text-slate-500")}>{state.label}</span>
                    )}
                  </div>
                  <div><CalToggle controlled on={state.enabled} disabled={!!arming[key] || !state.available || locked} label={`OctoMeet for ${e.name}`} onChange={(val) => arm(e, key, val)} /></div>
                </div>
              );
            })}
            {realEvents !== null && !eventsError && !display.length && <div className="py-16 text-center text-sm text-slate-400">No upcoming meetings on your calendar.</div>}
          </>
        ) : tab === "schedule" ? (
          <ScheduleMeeting onCreated={loadEvents} />
        ) : (
          <div className="space-y-6">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-4 py-3 text-sm">
              <span className="flex items-center gap-1.5 text-slate-600"><BrandIcon name="googleCalendar" size={16} /> Scheduling based on: <b>{user?.email}</b> (Google Calendar)</span>
              <span className="flex gap-4 text-[13px] font-semibold text-violet-600"><button onClick={() => toast("Change calendar - coming soon")}>Change Calendar</button><button onClick={() => toast("Scheduling settings - coming soon")}>Scheduling Settings</button></span>
            </div>
            <div>
              <h3 className="text-lg font-bold text-slate-900">Default scheduling links</h3>
              <p className="mb-4 text-sm text-slate-500">Allows others to schedule a meeting with you. <span className="text-slate-400">{tr("schedulingSoon")}</span></p>
              <div className="space-y-3">
                {links.map((l) => (
                  <div key={l.m} className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
                    <div className="flex items-center gap-3">
                      <CalToggle on={true} />
                      <div><div className="text-sm font-semibold text-slate-800">{l.m}-minute Meeting</div></div>
                    </div>
                    <Link2 size={16} className="text-slate-400" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Event detail popover (from a month-grid chip): report link / status / arm toggle + join. */}
      {pick && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" onClick={() => setPick(null)}>
          <div role="dialog" aria-label={pick.title} aria-modal="true" className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-violet-50"><Video size={18} className="text-violet-600" /></div>
              <div className="min-w-0 flex-1">
                <div className="text-base font-bold text-slate-900">{pick.title}</div>
                <div className="mt-0.5 text-[13px] text-slate-500">{pick.mtg && pick.mtg.date ? fmtDateFull(pick.mtg.date) : (pick.startIso ? fmtEv(pick.startIso).date : "")}{pick.timeLabel ? " · " + pick.timeLabel : ""}</div>
              </div>
              <button aria-label="Close event details" onClick={() => setPick(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <div className="mb-4 flex items-center gap-1.5 text-[13px] text-slate-500"><Users size={14} className="text-slate-400" /> {(pick.startIso && pick.endIso && totalTime(pick.startIso, pick.endIso, pick.ppl)) || `${pick.ppl || 0} guest${pick.ppl === 1 ? "" : "s"}`}</div>
            {pickMtg && pickMtg.status === "done" ? (
              <button onClick={() => { onOpen(pickMtg.id); setPick(null); }} className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-left hover:bg-slate-100">
                <span className="flex items-center gap-2"><span className="flex h-7 items-center rounded-md px-2 text-[12px] font-bold text-white" style={{ background: scoreColor(pickMtg.scores.overall || pickMtg.scores.engagement) }}>{pickMtg.scores.overall || pickMtg.scores.engagement}</span><span className="text-[13px] font-semibold text-slate-700">Octo Score</span></span>
                <span className="text-[13px] font-semibold text-violet-600">View report ↗</span>
              </button>
            ) : ["recording", "in_call", "processing", "joining", "done"].includes(pickStatus) && captureDisplayStatus(pickStatus, pickCaptureMode) !== "awaiting_authorization" ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3"><StatusBadge status={pickStatus} captureMode={pickCaptureMode} /></div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between rounded-xl border border-slate-200 px-4 py-3">
                  <span role="status" className="text-[13px] font-medium text-slate-700">{pickState.label}</span>
                  <CalToggle controlled on={pickState.enabled} disabled={!!arming[pickKey] || !pickState.available} label={`OctoMeet for ${pick.title}`} onChange={(val) => arm(pickEvent, pickKey, val)} />
                </div>
                {pickCaptureMode === "zoom_rtms" && pickState.enabled && <p className="text-[12px] leading-relaxed text-slate-500">{zoomAuthorizationSummary(CUR_LANG)}</p>}
                {pick.url && <a href={pick.url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-1.5 rounded-xl bg-violet-600 px-4 py-2.5 text-[13px] font-semibold text-white hover:bg-violet-500"><Video size={15} /> Join with {platformLabel(pick.url) || "meeting"}</a>}
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
// Smart Scheduler (internal): find free slots in Google Calendar, pick one, create the event
// with a Meet link + invites, and auto-arm the OctoMeet bot for it.
function ScheduleMeeting({ onCreated }) {
  const [title, setTitle] = useState("");
  const [attendees, setAttendees] = useState("");
  const [durationMin, setDuration] = useState(30);
  const [slots, setSlots] = useState(null);
  const [picked, setPicked] = useState(null);
  const [loading, setLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;

  const findSlots = async () => {
    setLoading(true); setSlots(null); setPicked(null);
    try {
      const r = await fetch("/api/calendar/free-slots", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ durationMin, days: 7, timeZone: tz }) });
      const d = await r.json();
      if (!r.ok) { toast(d.error === "google_disconnected" ? "Reconnect Google to schedule" : "Couldn't load free times"); setSlots([]); }
      else setSlots(d.slots || []);
    } catch (e) { toast("Network error"); setSlots([]); } finally { setLoading(false); }
  };
  const create = async () => {
    if (!picked) return toast("Pick a time slot first");
    if (!title.trim()) return toast("Add a meeting title");
    setCreating(true);
    try {
      const emails = attendees.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
      const r = await fetch("/api/calendar/create-meeting", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: title.trim(), start: picked.start, durationMin, attendees: emails, timeZone: tz }) });
      const d = await r.json();
      if (!r.ok) { toast(d.error === "google_disconnected" ? "Reconnect Google to schedule" : "Error: " + (d.error || "failed")); return; }
      toast(d.armed && d.armed.ok ? "Meeting created - OctoMeet will join & record 🗓️" : (d.armed && d.armed.skippedAutoJoinOff) ? "Meeting created (auto-join is off)" : "Meeting created ✓");
      setTitle(""); setAttendees(""); setPicked(null); setSlots(null);
      onCreated && onCreated();
    } catch (e) { toast("Network error"); } finally { setCreating(false); }
  };

  const dayKey = (iso) => new Date(iso).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  const hhmm = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const groups = {};
  (slots || []).forEach((s) => { const k = dayKey(s.start); (groups[k] = groups[k] || []).push(s); });

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div className="flex items-center gap-3 rounded-xl border border-violet-100 bg-violet-50/60 px-4 py-3">
        <OctoLogo size={22} />
        <div className="text-[13px] text-slate-600">Pick a free time from your Google Calendar. OctoMeet creates the event with a Meet link, invites everyone, and joins to record automatically.</div>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <label className="text-[12px] font-semibold text-slate-500">Meeting title</label>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Product sync with Acme" className="mt-1 mb-4 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
        <label className="text-[12px] font-semibold text-slate-500">Invite (emails, comma or space separated)</label>
        <input value={attendees} onChange={(e) => setAttendees(e.target.value)} placeholder="alex@acme.com, maria@acme.com" className="mt-1 mb-4 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
        <label className="text-[12px] font-semibold text-slate-500">Duration</label>
        <div className="mt-1.5 flex gap-2">
          {[15, 30, 45, 60].map((m) => (
            <button key={m} onClick={() => { setDuration(m); setSlots(null); setPicked(null); }} className={"rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition " + (durationMin === m ? "bg-violet-600 text-white" : "border border-slate-200 text-slate-600 hover:bg-slate-50")}>{m} min</button>
          ))}
          <div className="flex-1" />
          <button onClick={findSlots} disabled={loading} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{loading ? <Loader2 size={15} className="animate-spin" /> : <Calendar size={15} />} Find free times</button>
        </div>
      </div>

      {slots !== null && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          {slots.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">No free slots in the next 7 days for a {durationMin}-min meeting. Try a shorter duration.</div>
          ) : (
            <>
              <div className="mb-3 text-[13px] font-semibold text-slate-700">Free times (next 7 days)</div>
              <div className="space-y-4">
                {Object.entries(groups).map(([day, items]) => (
                  <div key={day}>
                    <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-slate-400">{day}</div>
                    <div className="flex flex-wrap gap-2">
                      {items.map((s) => (
                        <button key={s.start} onClick={() => setPicked(s)} className={"rounded-lg px-3 py-1.5 text-[13px] font-medium transition " + (picked && picked.start === s.start ? "bg-violet-600 text-white" : "border border-slate-200 text-slate-700 hover:border-violet-300 hover:bg-violet-50")}>{hhmm(s.start)}</button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-4">
                <div className="text-[12px] text-slate-500">{picked ? <>Selected: <b className="text-slate-700">{dayKey(picked.start)} · {hhmm(picked.start)}</b></> : "Pick a time above"}</div>
                <button onClick={create} disabled={creating || !picked || !title.trim()} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-50">{creating ? <Loader2 size={15} className="animate-spin" /> : <Video size={15} />} Create meeting + Meet link</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
function CalToggle({ on, onChange, controlled = false, disabled = false, label = "Auto-join meetings" }) {
  const [v, setV] = useState(on);
  useEffect(() => { setV(on); }, [on]);
  const value = controlled ? !!on : v;
  const toggle = () => { const n = !value; if (!controlled) setV(n); if (onChange) onChange(n); };
  return <button type="button" role="switch" aria-checked={!!value} aria-label={label} disabled={disabled} onClick={toggle} className="relative flex h-11 w-11 shrink-0 items-center rounded-lg disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"><span className={"relative block h-6 w-11 rounded-full transition " + (value ? "bg-emerald-500" : "bg-slate-200")}><span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all " + (value ? "left-[22px]" : "left-0.5")} /></span></button>;
}

/* ============================ ANALYTICS ============================= */
// Inline analytics over a chosen set of meetings (the selection in Reports).
function AnalyticsPanel({ meetings, onOpen, onClose }) {
  const M = meetings || [];
  const n = M.length;
  const partCount = (m) => (m.participantsCount != null ? m.participantsCount : (m.participants ? m.participants.length : 0));
  const totalMin = M.reduce((a, m) => a + (m.durationMin || 0), 0);
  const avgMin = n ? Math.round(totalMin / n) : 0;
  const avg = (f) => (n ? Math.round(M.reduce((a, m) => a + (f(m) || 0), 0) / n) : 0);
  const avgScore = avg((m) => m.scores && m.scores.overall);
  const avgEng = avg((m) => m.scores && m.scores.engagement);
  const avgPart = n ? (M.reduce((a, m) => a + partCount(m), 0) / n).toFixed(1) : "0";

  const allAI = M.flatMap((m) => m.actionItems || []);
  const aiTotal = allAI.length;
  const aiOwner = allAI.filter((a) => a.owner && String(a.owner).trim()).length;
  const aiDue = allAI.filter((a) => a.due && String(a.due).trim()).length;
  const execScore = aiTotal ? Math.round(100 * ((aiOwner / aiTotal) * 0.5 + (aiDue / aiTotal) * 0.5)) : 0;
  const withAgendaFollow = M.filter((m) => (m.actionItems || []).length || (m.nextSteps || []).length).length;
  const followRate = n ? Math.round((withAgendaFollow / n) * 100) : 0;

  const speakerAgg = {};
  M.forEach((m) => (m.participants || []).forEach((p) => { const k = p.name || "Speaker"; (speakerAgg[k] = speakerAgg[k] || { name: k, talk: 0, meets: 0 }); speakerAgg[k].talk += p.talkPct || 0; speakerAgg[k].meets++; }));
  const speakers = Object.values(speakerAgg).map((s) => ({ name: s.name, avgTalk: Math.round(s.talk / Math.max(1, s.meets)), meets: s.meets })).sort((a, b) => b.meets - a.meets).slice(0, 8);
  const silent = M.reduce((a, m) => a + (m.participants || []).filter((p) => (p.talkPct || 0) === 0).length, 0);

  const sent = { Positive: 0, Neutral: 0, Negative: 0 };
  M.forEach((m) => { const l = m.sentimentLabel || "Neutral"; sent[l] = (sent[l] || 0) + 1; });
  const topicCount = {}; M.forEach((m) => (m.topics || []).forEach((t) => (topicCount[t] = (topicCount[t] || 0) + 1)));
  const topTopics = Object.entries(topicCount).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const srcCount = {}; M.forEach((m) => { const s = m.source || "Other"; srcCount[s] = (srcCount[s] || 0) + 1; });

  const couldBeEmail = M.filter((m) => (m.actionItems || []).length === 0 && (m.scores && m.scores.engagement || 0) < 40);
  const longMeetings = M.filter((m) => (m.durationMin || 0) > 60);

  const Kpi = ({ label, value, sub, color }) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="text-[12px] font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-2xl font-bold" style={{ color: color || "#1e293b" }}>{value}</div>
      {sub && <div className="mt-0.5 text-[11px] text-slate-400">{sub}</div>}
    </div>
  );
  const Gauge = ({ label, value }) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-baseline justify-between"><span className="text-[13px] font-semibold text-slate-700">{label}</span><span className="text-lg font-bold" style={{ color: scoreColor(value) }}>{value}</span></div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full" style={{ width: value + "%", background: scoreColor(value) }} /></div>
    </div>
  );
  const Bars = ({ title, rows, max, fmt }) => (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 text-sm font-bold text-slate-800">{title}</div>
      {rows.length ? (
        <div className="space-y-2.5">
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="w-40 shrink-0 truncate text-[13px] text-slate-600">{r.label}</div>
              <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-violet-500" style={{ width: (max ? Math.round((r.value / max) * 100) : r.value) + "%" }} /></div>
              <div className="w-14 shrink-0 text-right text-[12px] font-semibold text-slate-700">{fmt ? fmt(r.value) : r.value}</div>
            </div>
          ))}
        </div>
      ) : <div className="py-6 text-center text-[13px] text-slate-400">No data yet.</div>}
    </div>
  );
  const H = ({ children }) => <div className="mt-2 mb-1 text-[13px] font-bold uppercase tracking-wide text-slate-400">{children}</div>;
  const maxTopic = Math.max(1, ...topTopics.map((t) => t[1]));
  const maxSrc = Math.max(1, ...Object.values(srcCount));

  return (
    <div className="mb-6">
      <div className="mb-4 flex items-center gap-3">
        <button onClick={onClose} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white shadow-sm transition hover:bg-violet-500"><ArrowLeft size={15} /> Back to reports</button>
        <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><BarChart3 size={16} className="text-violet-600" /> Analytics · {n} meeting{n === 1 ? "" : "s"} selected</div>
      </div>
      {n === 0 ? (
        <div className="py-24 text-center text-sm text-slate-400">Select meetings to see analytics.</div>
      ) : (
          <div className="space-y-6">
            <H>Overview</H>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
              <Kpi label="Meetings" value={n} />
              <Kpi label="Total hours" value={(totalMin / 60).toFixed(1)} />
              <Kpi label="Avg duration" value={avgMin + "m"} />
              <Kpi label="Avg participants" value={avgPart} />
              <Kpi label="Avg Octo Score" value={avgScore} color={scoreColor(avgScore)} />
            </div>

            <H>Scores</H>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Gauge label="Meeting Quality" value={avgScore} />
              <Gauge label="Engagement" value={avgEng} />
              <Gauge label="Execution" value={execScore} />
            </div>

            <H>People & Participation</H>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Bars title="Most active people (avg talk-time)" rows={speakers.map((s) => ({ label: s.name, value: s.avgTalk }))} max={100} fmt={(v) => v + "%"} />
              <div className="grid grid-cols-2 gap-3">
                <Kpi label="Silent participants" value={silent} sub="never spoke" color={silent ? "#F97316" : "#16A34A"} />
                <Kpi label="Balanced talk-time" value={avg((m) => m.scores && m.scores.balance)} color={scoreColor(avg((m) => m.scores && m.scores.balance))} />
                <Kpi label="Positive sentiment" value={sent.Positive} sub="meetings" color="#16A34A" />
                <Kpi label="Negative sentiment" value={sent.Negative} sub="meetings" color={sent.Negative ? "#EF4444" : "#94A3B8"} />
              </div>
            </div>

            <H>Meeting Effectiveness & Execution</H>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi label="Action items" value={aiTotal} />
              <Kpi label="With owner" value={aiTotal ? Math.round((aiOwner / aiTotal) * 100) + "%" : "-"} color={scoreColor(aiTotal ? (aiOwner / aiTotal) * 100 : 0)} />
              <Kpi label="With deadline" value={aiTotal ? Math.round((aiDue / aiTotal) * 100) + "%" : "-"} color={scoreColor(aiTotal ? (aiDue / aiTotal) * 100 : 0)} />
              <Kpi label="With follow-up" value={followRate + "%"} sub="have next steps" color={scoreColor(followRate)} />
            </div>

            <H>Meeting Intelligence</H>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Bars title="Top topics" rows={topTopics.map(([t, c]) => ({ label: t, value: c }))} max={maxTopic} />
              <Bars title="Meetings by source" rows={Object.entries(srcCount).map(([s, c]) => ({ label: s, value: c }))} max={maxSrc} />
            </div>

            <H>Improvement Opportunities</H>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div><div className="text-2xl font-bold text-amber-700">{couldBeEmail.length}</div><div className="text-[12px] text-slate-600">Could have been an email <span className="text-slate-400">(no action items, low engagement)</span></div></div>
                <div><div className="text-2xl font-bold text-amber-700">{longMeetings.length}</div><div className="text-[12px] text-slate-600">Long meetings <span className="text-slate-400">(over 60 min)</span></div></div>
                <div><div className="text-2xl font-bold text-amber-700">{silent}</div><div className="text-[12px] text-slate-600">Silent participants <span className="text-slate-400">(consider not inviting)</span></div></div>
              </div>
              {(couldBeEmail.length > 0) && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {couldBeEmail.slice(0, 6).map((m) => (
                    <button key={m.id} onClick={() => onOpen(m.id)} className="rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-[12px] font-medium text-slate-600 hover:border-amber-300">{m.title}</button>
                  ))}
                </div>
              )}
            </div>

            <p className="pt-2 text-center text-[11px] leading-relaxed text-slate-400">
              Computed from the selected meetings. Deeper KPIs (punctuality, invited-vs-attended, camera/mic, technical audio quality, agenda adherence) arrive with the in-house capture bot, which surfaces that data.
            </p>
          </div>
      )}
    </div>
  );
}

/* ============================ FOR YOU ============================= */
// ---- Personal aggregation helpers (For You / Coaching / Recommendations), all from REAL data ----
// Match a participant/speaker name to the signed-in user ("me").
const meNameTokens = (user) => String((user && (user.name || user.email)) || "").toLowerCase().split(/[\s@._-]+/).filter((t) => t.length > 1);
const isMe = (name, user) => { const ft = firstToken(name); if (!ft) return false; return meNameTokens(user).some((t) => t === ft || t.startsWith(ft) || ft.startsWith(t)); };
const myPart = (m, user) => (m.participants || []).find((p) => p && isMe(p.name, user)) || (m.participants || []).find((p) => p && p.isHost) || null;
const myTurns = (m, user) => (m.transcript || []).filter((t) => t && isMe(t.speaker, user));
const FILLER_RE = /\b(um+|uh+|er+|mm+|hmm+|you know|i mean)\b/gi;
const fillerPctOf = (turns) => { const text = turns.map((t) => t.text || "").join(" "); const w = text.split(/\s+/).filter(Boolean).length; return w ? Math.round(((text.match(FILLER_RE) || []).length / w) * 1000) / 10 : null; };
const questionsOf = (turns) => turns.reduce((n, t) => n + (((t.text || "").match(/\?/g) || []).length), 0);
// Real, completed meetings the user attended, each with their per-meeting coaching metrics.
function myMeetingStats(meetings, user) {
  const out = [];
  for (const m of (meetings || [])) {
    if (!m || !m.real || (m.status && m.status !== "done")) continue;
    const p = myPart(m, user); if (!p) continue;
    const turns = myTurns(m, user);
    out.push({ m, talkPct: p.talkPct || 0, wpm: p.wpm || 0, fillerPct: turns.length ? fillerPctOf(turns) : null, questions: questionsOf(turns), charisma: (m.scores && m.scores.charisma) || 0, balance: (m.scores && m.scores.balance) || 0 });
  }
  return out.sort((a, b) => whenMs(b.m) - whenMs(a.m));
}
const rangeLabel = (list) => { const ds = list.map((m) => m.date).filter(Boolean).sort(); return ds.length ? `${fmtDateShort(ds[0])} - ${fmtDateShort(ds[ds.length - 1])}` : ""; };
const avgOf = (arr, f) => { const v = arr.map(f).filter((x) => x != null && !Number.isNaN(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

// Read.ai-style pastel initial badges, stable color per name.
const AVA_COLORS = [
  { bg: "#EAD9FB", fg: "#7C3AED" }, { bg: "#FBD9E8", fg: "#DB2777" },
  { bg: "#D6F0E1", fg: "#059669" }, { bg: "#FDE7CC", fg: "#C2740B" },
  { bg: "#D8E6FB", fg: "#2563EB" }, { bg: "#F2D8FB", fg: "#A21CAF" },
  { bg: "#D3F0F4", fg: "#0E7490" }, { bg: "#FBDAD6", fg: "#DC2626" },
];
const avaColor = (name) => { const s = String(name || ""); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return AVA_COLORS[h % AVA_COLORS.length]; };
const clamp2 = { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" };

function AvatarStack({ names, max = 4 }) {
  const list = names || [];
  const shown = list.slice(0, max);
  const extra = list.length - shown.length;
  return (
    <div className="flex flex-none items-center -space-x-1.5">
      {shown.map((n, i) => { const c = avaColor(n); return (
        <span key={i} title={n} className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white text-[9.5px] font-bold" style={{ background: c.bg, color: c.fg }}>{initialsOf(n)}</span>
      ); })}
      {extra > 0 && <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-slate-100 text-[9.5px] font-bold text-slate-500">+{extra}</span>}
    </div>
  );
}

// One expandable "Topics" row: collapsed shows counts + progress + avatars; expanded shows the
// synthesized summary, video clips (from real highlights), action items (For me/All) and Q&A.
function TopicCard({ g, onOpen, onAsk, user }) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState("all");
  const acts = scope === "me" ? g.actions.filter((a) => isMe(a.owner, user)) : g.actions;
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition hover:bg-slate-50">
        {open ? <ChevronDown size={16} className="flex-none text-slate-400" /> : <ChevronRight size={16} className="flex-none text-slate-400" />}
        <div className="min-w-0 flex-1">
          <h4 className="truncate text-[14px] font-semibold text-slate-800">{g.topic}</h4>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
            <span className="flex items-center gap-1"><Play size={11} className="text-violet-400" />{g.clips.length}</span>
            <span className="flex items-center gap-1"><CheckCircle2 size={11} className="text-violet-400" />{g.actions.length}</span>
            <span className="flex items-center gap-1"><HelpCircle size={11} className="text-violet-400" />{g.qas.length}</span>
            <span>From {g.count} meeting{g.count === 1 ? "" : "s"}{g.dateRange ? " " + g.dateRange : ""}</span>
          </div>
        </div>
        <div className="hidden flex-none flex-col items-end gap-1 sm:flex">
          <span className="text-[11px] font-semibold text-violet-600">{g.pct}% of meetings</span>
          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-violet-500" style={{ width: Math.max(5, g.pct) + "%" }} /></div>
        </div>
        <AvatarStack names={g.partNames} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-slate-100 bg-slate-50/60 px-4 py-4">
          {g.summary && (
            <div>
              <div className="mb-1 flex items-center gap-1.5 text-[12px] font-bold text-slate-700"><Sparkles size={13} className="text-violet-500" /> Summary</div>
              <p className="text-[13px] leading-relaxed text-slate-600">{g.summary}</p>
            </div>
          )}
          {g.clips.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-slate-700"><Play size={13} className="text-violet-500" /> Clips ({g.clips.length})</div>
              <div className="no-scrollbar flex gap-3 overflow-x-auto pb-1">
                {g.clips.slice(0, 10).map((c, i) => (
                  <button key={i} onClick={() => onOpen(c.meeting.id)} className="w-40 flex-none text-left">
                    <VideoThumb src={c.meeting.video} source={c.meeting.source} poster={c.meeting.cover_url} at={c.at != null ? c.at : c.meeting.coverAt} size={90} rounded="rounded-lg" showBadge onClick={() => onOpen(c.meeting.id)} />
                    <p className="mt-1.5 text-[11px] leading-snug text-slate-600" style={clamp2}>{c.text}</p>
                    <p className="mt-0.5 truncate text-[10px] text-slate-400">{c.meeting.title}</p>
                  </button>
                ))}
              </div>
            </div>
          )}
          {g.actions.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[12px] font-bold text-slate-700"><CheckCircle2 size={13} className="text-violet-500" /> Action Items</div>
                <div className="flex rounded-lg bg-white p-0.5 text-[11px] shadow-sm"><button onClick={() => setScope("me")} className={"rounded-md px-2 py-0.5 font-semibold " + (scope === "me" ? "bg-violet-600 text-white" : "text-slate-500")}>For me</button><button onClick={() => setScope("all")} className={"rounded-md px-2 py-0.5 font-semibold " + (scope === "all" ? "bg-violet-600 text-white" : "text-slate-500")}>All</button></div>
              </div>
              {acts.length ? <div className="space-y-1.5">
                {acts.slice(0, 8).map((a, i) => (
                  <button key={i} onClick={() => onOpen(a.meeting.id)} className="block w-full text-left text-[12.5px] leading-snug text-slate-600 hover:text-violet-700">{a.owner ? <b className="text-slate-800">{a.owner}: </b> : ""}{a.task} <span className="text-[11px] text-slate-400">- {a.meeting.title}</span></button>
                ))}
              </div> : <p className="text-[12px] text-slate-400">No action items assigned to you.</p>}
            </div>
          )}
          {g.qas.length > 0 && (
            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[12px] font-bold text-slate-700"><Quote size={13} className="text-amber-500" /> Key Questions &amp; Answers</div>
              <div className="space-y-2.5">
                {g.qas.slice(0, 5).map((q, i) => (
                  <div key={i}>
                    <div className="flex items-start gap-2">
                      <button onClick={() => onOpen(q.meeting.id)} className="flex-1 text-left text-[12.5px] font-semibold text-slate-700 hover:text-violet-700">Question: {q.q}</button>
                      <button onClick={() => onAsk(`In "${q.meeting.title}": ${q.q}`)} className="flex-none text-[11px] font-semibold text-violet-500 underline decoration-violet-200 hover:text-violet-700">Ask Octo</button>
                    </div>
                    {q.a && <div className="mt-1 rounded-lg border-l-2 border-violet-300 bg-white px-3 py-2 text-[12.5px] leading-snug text-slate-600"><b className="text-violet-600">Proposed answer:</b> {q.a}</div>}
                    <div className="mt-1 text-[10.5px] text-slate-400">{fmtDateShort(q.meeting.date)} - {q.meeting.title}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ForYouView({ meetings, onOpen, onAsk, user }) {
  const [aiFilter, setAiFilter] = useState("me");
  const real = useMemo(() => (meetings || []).filter((m) => m.real && m.status === "done"), [meetings]);
  const uName = ((user && user.name) || (user && user.email) || "there").split(" ")[0];
  const hi = (() => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"; })();

  // Topic progression: cluster meetings by topic, enrich each with clips/actions/Q&A/participants.
  const topicGroups = useMemo(() => {
    const map = new Map();
    for (const m of real) for (const t of (m.topics || [])) {
      const key = String(t).trim().toLowerCase(); if (!key) continue;
      if (!map.has(key)) map.set(key, { topic: t, meetings: [] });
      map.get(key).meetings.push(m);
    }
    return [...map.values()].map((grp) => {
      const ms = grp.meetings;
      const dates = ms.map((m) => m.date).filter(Boolean).sort();
      const partNames = [...new Set(ms.flatMap((m) => (m.participants || []).map((p) => p.name).filter(Boolean)))];
      const clips = ms.flatMap((m) => (m.highlights || []).filter((h) => h.text).map((h) => ({ ...h, meeting: m })));
      const actions = ms.flatMap((m) => (m.actionItems || []).filter((a) => a.task).map((a) => ({ ...a, meeting: m })));
      const qas = ms.flatMap((m) => (m.keyQA || []).filter((q) => q.q).map((q) => ({ ...q, meeting: m })));
      const summary = ms.filter((m) => m.summary && m.summary.length > 20).slice(0, 2).map((m) => (m.summary || "").replace(/\s+/g, " ").trim()).join(" ");
      return { topic: grp.topic, meetings: ms, count: ms.length, pct: Math.round((ms.length / real.length) * 100),
        dateRange: dates.length ? `${fmtDateShort(dates[0])}${dates.length > 1 ? " - " + fmtDateShort(dates[dates.length - 1]) : ""}` : "",
        partNames, clips, actions, qas, summary };
    }).sort((a, b) => b.count - a.count).slice(0, 8);
  }, [real]);

  const allActions = real.flatMap((m) => (m.actionItems || []).filter((a) => a.task).map((a) => ({ ...a, meeting: m.title, id: m.id, date: m.date })));
  const actions = (aiFilter === "me" ? allActions.filter((a) => isMe(a.owner, user)) : allActions).slice(0, 40);
  const qas = real.flatMap((m) => (m.keyQA || []).filter((q) => q.q).map((q) => ({ ...q, meeting: m.title, id: m.id, date: m.date })));
  const summaries = real.filter((m) => m.summary && m.summary.length > 30);
  const lead = summaries.find((m) => m.video) || summaries[0];
  const recapFull = summaries.slice(0, 3).map((m) => (m.summary || "").replace(/\s+/g, " ").trim()).join(" ");
  const recap = recapFull.length > 560 ? recapFull.slice(0, 560) + "..." : recapFull;
  const missed = real.filter((m) => !(m.participants || []).some((p) => isMe(p.name, user)));
  const avgScore = (() => { const v = real.map((m) => (m.scores && m.scores.overall) || 0).filter((x) => x > 0); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; })();

  if (!real.length) return (
    <>
      <SectionTop title="For You" onAsk={onAsk} />
      <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-400">Once your meetings are recorded and analyzed, your personalized digest - topics, action items and key questions across meetings - will appear here.</div>
    </>
  );
  return (
    <>
      <SectionTop title="For You" onAsk={onAsk} right={<span className="flex items-center gap-2 rounded-lg bg-slate-100 px-3.5 py-2 text-[13px] font-medium text-slate-600"><Calendar size={14} className="text-slate-400" /> {rangeLabel(real)}</span>} />
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0 space-y-5">
            {/* Greeting recap */}
            <div className="rounded-2xl border border-violet-200 bg-white p-5 shadow-sm">
              <h2 className="text-2xl font-bold text-violet-700">{hi}, {uName}</h2>
              <p className="mt-1 text-[13px] font-medium text-slate-500">Here's what happened {rangeLabel(real) || `across your ${real.length} recent meeting${real.length === 1 ? "" : "s"}`}</p>
              <div className="mt-3 flex gap-4">
                <p className="flex-1 text-sm leading-relaxed text-slate-600">{recap || (lead && lead.summary) || "Your digest will appear here."}</p>
                {lead && lead.video && <VideoThumb src={lead.video} source={lead.source} poster={lead.cover_url} at={lead.coverAt} size={120} rounded="rounded-xl" showBadge={false} onClick={() => onOpen(lead.id)} />}
              </div>
            </div>

            {/* Topics - expandable */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-slate-800"><MessageSquareText size={16} className="text-violet-500" /> Topics</h3>
              <p className="mb-3 mt-0.5 text-[12.5px] text-slate-400">Topic progression from meetings you own or were invited to</p>
              {topicGroups.length ? <div className="space-y-2">
                {topicGroups.map((g, i) => <TopicCard key={i} g={g} onOpen={onOpen} onAsk={onAsk} user={user} />)}
              </div> : <p className="text-sm text-slate-400">No topics yet.</p>}
            </div>

            {/* What you missed */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h3 className="flex items-center gap-2 text-[15px] font-bold text-slate-800"><Eye size={16} className="text-fuchsia-500" /> What you missed</h3>
              <p className="mb-3 mt-0.5 text-[12.5px] text-slate-400">Meetings you did not speak in during this period</p>
              {missed.length ? <div className="space-y-2">
                {missed.slice(0, 6).map((m, i) => (
                  <button key={i} onClick={() => onOpen(m.id)} className="flex w-full items-center gap-3 rounded-xl bg-slate-50 p-3 text-left transition hover:bg-slate-100">
                    {m.video && <VideoThumb src={m.video} source={m.source} poster={m.cover_url} at={m.coverAt} size={54} rounded="rounded-lg" showBadge={false} onClick={() => onOpen(m.id)} />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[13px] font-semibold text-slate-800">{m.title}</div>
                      <p className="text-[12px] text-slate-500" style={clamp2}>{m.summary || "No summary."}</p>
                      <div className="mt-0.5 text-[11px] text-slate-400">{fmtDateShort(m.date)} - {(m.participants || []).length} participant{(m.participants || []).length === 1 ? "" : "s"}</div>
                    </div>
                    <ChevronRight size={16} className="flex-none text-slate-300" />
                  </button>
                ))}
              </div> : (
                <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center">
                  <Eye size={22} className="mx-auto text-slate-300" />
                  <p className="mt-2 text-[13px] font-medium text-slate-500">You did not miss any meetings in this time period</p>
                  <p className="text-[12px] text-slate-400">When you miss meetings, a recap will show up here.</p>
                </div>
              )}
            </div>
          </div>

          {/* Right rail */}
          <div className="space-y-5">
            {/* Digest stats (OctoMeet take on Daily Read) */}
            <div className="rounded-2xl border border-violet-900/20 bg-gradient-to-br from-[#1f1a3d] to-[#14122e] p-4 text-white shadow-sm">
              <div className="flex items-center gap-2 text-[13px] font-bold"><Sparkles size={15} className="text-violet-300" /> Your digest</div>
              <p className="mt-0.5 text-[11.5px] text-violet-200/80">{rangeLabel(real)}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-white/5 px-3 py-2"><div className="text-lg font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{real.length}</div><div className="text-[10.5px] text-violet-200/70">meetings</div></div>
                <div className="rounded-lg bg-white/5 px-3 py-2"><div className="text-lg font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{avgScore != null ? avgScore : "-"}</div><div className="text-[10.5px] text-violet-200/70">avg Octo Score</div></div>
                <div className="rounded-lg bg-white/5 px-3 py-2"><div className="text-lg font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{allActions.length}</div><div className="text-[10.5px] text-violet-200/70">action items</div></div>
                <div className="rounded-lg bg-white/5 px-3 py-2"><div className="text-lg font-bold" style={{ fontVariantNumeric: "tabular-nums" }}>{qas.length}</div><div className="text-[10.5px] text-violet-200/70">key questions</div></div>
              </div>
            </div>

            {/* Action Items */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><CheckCircle2 size={16} className="text-violet-500" /> Action Items</h3>
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-[12px]"><button onClick={() => setAiFilter("me")} className={"rounded-md px-2 py-0.5 font-semibold " + (aiFilter === "me" ? "bg-violet-600 text-white" : "text-slate-500")}>For me</button><button onClick={() => setAiFilter("all")} className={"rounded-md px-2 py-0.5 font-semibold " + (aiFilter === "all" ? "bg-violet-600 text-white" : "text-slate-500")}>All</button></div>
              </div>
              {actions.length ? <div className="no-scrollbar max-h-[380px] space-y-3 overflow-y-auto pr-1">
                {actions.map((a, i) => (
                  <div key={i} className="border-b border-slate-100 pb-3 last:border-0">
                    <div className="flex items-start gap-2">
                      <button onClick={() => onOpen(a.id)} className="flex-1 text-left text-[13px] leading-snug text-slate-700 hover:text-violet-700">{a.owner ? <b>{a.owner}: </b> : ""}{a.task}</button>
                      <button onClick={() => onAsk(`About the action item "${a.task}" from "${a.meeting}"`)} className="flex-none text-[11px] font-semibold text-violet-500 underline decoration-violet-200 hover:text-violet-700">Ask Octo</button>
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400"><Calendar size={11} /> {a.date ? fmtDateShort(a.date) : ""} - {a.meeting}</div>
                  </div>
                ))}
              </div> : <p className="text-sm text-slate-400">{aiFilter === "me" ? "No action items assigned to you." : "No action items yet."}</p>}
            </div>

            {/* Key Questions */}
            {qas.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-800"><Quote size={16} className="text-amber-500" /> Key Questions</h3>
                <div className="no-scrollbar max-h-[380px] space-y-3 overflow-y-auto pr-1">
                  {qas.slice(0, 30).map((q, i) => (
                    <div key={i} className="border-b border-slate-100 pb-3 last:border-0">
                      <div className="flex items-start gap-2">
                        <button onClick={() => onOpen(q.id)} className="flex-1 text-left text-[13px] leading-snug text-slate-700 hover:text-violet-700">{q.q}</button>
                        <button onClick={() => onAsk(`In "${q.meeting}": ${q.q}`)} className="flex-none text-[11px] font-semibold text-violet-500 underline decoration-violet-200 hover:text-violet-700">Ask Octo</button>
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400"><Calendar size={11} /> {q.date ? fmtDateShort(q.date) : ""} - {q.meeting}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/* ============================ COACHING ============================ */
function CoachingView({ meetings, onAsk, onOpen, user }) {
  const stats = useMemo(() => myMeetingStats(meetings, user), [meetings, user]);
  const [metric, setMetric] = useState("pace");
  const avgWpm = avgOf(stats.filter((s) => s.wpm > 0), (s) => s.wpm);
  const avgFiller = avgOf(stats.filter((s) => s.fillerPct != null), (s) => s.fillerPct);
  const avgChar = avgOf(stats.filter((s) => s.charisma > 0), (s) => s.charisma);
  const avgQ = avgOf(stats, (s) => s.questions);
  const avgBal = avgOf(stats.filter((s) => s.balance > 0), (s) => s.balance);
  const r1 = (v) => (v == null ? "-" : Math.round(v));
  const r10 = (v) => (v == null ? "-" : Math.round(v * 10) / 10);
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const paceOk = avgWpm != null && avgWpm >= 130 && avgWpm <= 175;
  const fillerOk = avgFiller != null && avgFiller <= 4;
  const charOk = avgChar != null && avgChar >= 70;

  const METRICS = {
    pace: { label: "Talking pace", icon: Activity, val: avgWpm == null ? "-" : r1(avgWpm) + " wpm", ok: paceOk, head: avgWpm == null ? "-" : r1(avgWpm) + " wpm",
      desc: avgWpm == null ? "Not enough data yet." : `Your average rate of speech in words per minute. You speak at ${r1(avgWpm)} WPM${paceOk ? ", within the recommended 130-175 WPM range. Keep it up!" : avgWpm < 130 ? ", a bit below the recommended 130-175 WPM range." : ", above the recommended 130-175 WPM range - try slowing down."}`,
      lo: 130, hi: 270, pos: avgWpm == null ? 0 : clamp((avgWpm - 130) / 140), grad: "linear-gradient(90deg,#10B981,#F59E0B,#F43F5E)", colLabel: "WPM", fmt: (s) => (s.wpm ? r1(s.wpm) : "-") },
    filler: { label: "Filler words", icon: MessageSquareText, val: avgFiller == null ? "-" : r10(avgFiller) + "%", ok: fillerOk, head: avgFiller == null ? "-" : r10(avgFiller) + "% of speech",
      desc: avgFiller == null ? "Not enough data yet." : `The share of your words that are fillers (um, uh, you know). ${r10(avgFiller)}% of your speech is filler words${fillerOk ? ", within the 4% target. Keep it up!" : " - aim for 4% or lower."}`,
      lo: 0, hi: 5, pos: avgFiller == null ? 0 : clamp(avgFiller / 5), grad: "linear-gradient(90deg,#10B981,#F59E0B,#F43F5E)", colLabel: "% Filler", fmt: (s) => (s.fillerPct == null ? "-" : r10(s.fillerPct) + "%") },
    charisma: { label: "Charisma", icon: Sparkles, val: avgChar == null ? "-" : r1(avgChar), ok: charOk, head: avgChar == null ? "-" : r1(avgChar),
      desc: avgChar == null ? "Not enough data yet." : `Your presence and delivery when you speak, out of 100. Your average charisma is ${r1(avgChar)}${charOk ? ", within the target of 70 or higher. Nice!" : " - room to grow with more energy and confidence."}`,
      lo: 50, hi: 100, pos: avgChar == null ? 0 : clamp((avgChar - 50) / 50), grad: "linear-gradient(90deg,#F43F5E,#F59E0B,#10B981)", colLabel: "Charisma", fmt: (s) => (s.charisma ? r1(s.charisma) : "-") },
    questions: { label: "Questions asked", icon: HelpCircle, val: avgQ == null ? "-" : (avgQ < 1 ? "<1" : r10(avgQ)) + " per meeting", ok: avgQ != null && avgQ >= 1, head: avgQ == null ? "-" : (avgQ < 1 ? "<1" : r10(avgQ)) + " per meeting",
      desc: avgQ == null ? "Not enough data yet." : `Questions you asked during your meetings. On average you ask ${avgQ < 1 ? "less than 1" : r10(avgQ)} question${avgQ >= 1 && avgQ < 2 ? "" : "s"} per meeting. Asking questions helps balance talk time and makes others feel included.`,
      lo: 0, hi: 5, pos: avgQ == null ? 0 : clamp(avgQ / 5), grad: "linear-gradient(90deg,#F59E0B,#10B981)", colLabel: "# Questions", fmt: (s) => String(s.questions) },
    balance: { label: "Talk-time balance", icon: Users, val: avgBal == null ? "-" : r1(avgBal), ok: avgBal != null && avgBal >= 60, head: avgBal == null ? "-" : r1(avgBal),
      desc: avgBal == null ? "Not enough data yet." : `How evenly talk time was shared in your meetings, out of 100. Your average is ${r1(avgBal)}${avgBal >= 60 ? " - well balanced." : " - try inviting others to speak more."}`,
      lo: 0, hi: 100, pos: avgBal == null ? 0 : clamp(avgBal / 100), grad: "linear-gradient(90deg,#F43F5E,#F59E0B,#10B981)", colLabel: "Balance", fmt: (s) => (s.balance ? r1(s.balance) : "-") },
  };
  const M = METRICS[metric];
  const groups = [["Clarity", ["pace", "filler"]], ["Impact", ["charisma", "questions", "balance"]]];

  if (!stats.length) return (
    <>
      <SectionTop title="Coaching" onAsk={onAsk} />
      <div className="flex flex-1 items-center justify-center px-6 text-center text-sm text-slate-400">Your speaking coaching - talking pace, filler words, charisma and more - appears here once you've recorded a few meetings.</div>
    </>
  );
  return (
    <>
      <SectionTop title="Coaching" onAsk={onAsk} right={<span className="flex items-center gap-2 rounded-lg bg-slate-100 px-3.5 py-2 text-[13px] font-medium text-slate-600"><Calendar size={14} className="text-slate-400" /> {rangeLabel(stats.map((s) => s.m))}</span>} />
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
          <div className="space-y-5">
            {groups.map(([g, keys]) => (
              <div key={g}>
                <h3 className="mb-2 text-base font-bold text-slate-900">{g}</h3>
                <div className="space-y-2">
                  {keys.map((k) => { const mm = METRICS[k]; const Ic = mm.icon; return (
                    <button key={k} onClick={() => setMetric(k)} className={"flex w-full items-center justify-between rounded-xl border bg-white p-3.5 text-left transition " + (metric === k ? "border-violet-300 ring-1 ring-violet-200" : "border-slate-200 hover:bg-slate-50")}>
                      <span className="flex items-center gap-2 text-sm text-slate-700"><Ic size={15} className="text-violet-400" /> {mm.label}</span>
                      <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">{mm.val} {mm.ok && <CheckCircle2 size={15} className="text-emerald-500" />}</span>
                    </button>
                  ); })}
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-6">
            <div>
              <div className="flex items-center justify-between"><h3 className="text-xl font-bold text-slate-900">{M.label}</h3><span className="flex items-center gap-1 text-lg font-bold text-slate-900">{M.head} {M.ok && <CheckCircle2 size={16} className="text-emerald-500" />}</span></div>
              <p className="mt-1 text-sm text-slate-500">{M.desc}</p>
              <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-center justify-between text-[12px] text-slate-400"><span>Range</span><span>Your average</span></div>
                <div className="relative mt-2 h-2 rounded-full" style={{ background: M.grad }}><span className="absolute -top-1 h-4 w-4 -translate-x-1/2 rounded-full border-2 border-violet-600 bg-white" style={{ left: (M.pos * 100) + "%" }} /></div>
                <div className="mt-1 flex justify-between text-[11px] text-slate-400"><span>{M.lo}</span><span>{M.hi}</span></div>
              </div>
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">Meetings</h3>
              <p className="mb-2 text-sm text-slate-500">Your {M.label.toLowerCase()} per meeting.</p>
              <div className="overflow-x-auto">
                <div className="min-w-[560px]">
                  <div className="grid grid-cols-[1.7fr_1.1fr_90px_90px] border-b border-slate-200 px-3 pb-2 text-[12px] font-semibold uppercase text-slate-400"><div>Meeting</div><div>Date &amp; Time</div><div>Talk Time</div><div>{M.colLabel}</div></div>
                  {stats.map((s, i) => (
                    <button key={i} onClick={() => onOpen(s.m.id)} className="grid w-full grid-cols-[1.7fr_1.1fr_90px_90px] items-center border-b border-slate-100 px-3 py-3 text-left text-[13px] hover:bg-slate-50">
                      <div className="min-w-0"><div className="truncate font-semibold text-slate-800">{s.m.title}</div><div className="text-[12px] text-slate-400">{(s.m.participants || []).length} participant{(s.m.participants || []).length === 1 ? "" : "s"}</div></div>
                      <div className="text-slate-500">{fmtDateShort(s.m.date)}<br />{s.m.timeStart}</div>
                      <div className="text-slate-600">{s.talkPct}%</div>
                      <div className="font-semibold text-slate-700">{M.fmt(s)}</div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
function CoachMetric({ icon: Icon, label, value, ok, active }) {
  return (
    <div className={"flex items-center justify-between rounded-xl border bg-white p-3.5 " + (active ? "border-violet-300 ring-1 ring-violet-200" : "border-slate-200")}>
      <span className="flex items-center gap-2 text-sm text-slate-700"><Icon size={15} className="text-violet-400" /> {label}</span>
      <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">{value} {ok && <CheckCircle2 size={15} className="text-emerald-500" />}</span>
    </div>
  );
}

/* ======================== RECOMMENDATIONS ========================= */
function RecommendationsView({ meetings, onAsk, onOpen, user }) {
  const KEY = "octomeet:rec:v1"; // per-item handled state, durable across reloads
  const [handled, setHandled] = useState(() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } });
  const [recTab, setRecTab] = useState("new");
  const [selId, setSelId] = useState(null);
  const mark = (mid, idx, val) => setHandled((h) => { const n = { ...h }; if (val) n[mid + "#" + idx] = val; else delete n[mid + "#" + idx]; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch {} return n; });

  const rows = useMemo(() => (meetings || [])
    .filter((m) => m.real && m.status === "done")
    .map((m) => ({ m, items: (m.actionItems || []).map((a, idx) => ({ ...a, idx, mid: m.id })).filter((a) => a.task) }))
    .filter((r) => r.items.length)
    .sort((a, b) => whenMs(b.m) - whenMs(a.m)), [meetings]);

  const forTab = rows.map((r) => ({ ...r, items: r.items.filter((a) => (recTab === "new" ? !handled[a.mid + "#" + a.idx] : !!handled[a.mid + "#" + a.idx])) })).filter((r) => r.items.length);
  const newCount = rows.reduce((n, r) => n + r.items.filter((a) => !handled[a.mid + "#" + a.idx]).length, 0);
  const cur = forTab.find((r) => r.m.id === selId) || forTab[0] || null;
  // Quote = the transcript turn nearest the action's timestamp (Read.ai's "More details").
  const quoteFor = (m, a) => { if (a.at == null || !m.transcript) return null; let best = null, bd = 1e9; for (const t of m.transcript) { const d = Math.abs((t.at || 0) - a.at); if (d < bd) { bd = d; best = t; } } return best && bd < 90 ? best : null; };

  return (
    <>
      <SectionTop title="Recommendations" onAsk={onAsk} right={<span className="flex items-center gap-2 rounded-lg bg-slate-100 px-3.5 py-2 text-[13px] font-medium text-slate-600"><Calendar size={14} className="text-slate-400" /> {rangeLabel(rows.map((r) => r.m))}</span>} />
      <div className="flex flex-1 overflow-hidden">
        <div className="w-80 shrink-0 overflow-y-auto border-r border-slate-200">
          <div className="flex items-center gap-4 border-b border-slate-200 px-4 py-3 text-sm font-semibold">
            <button onClick={() => { setRecTab("new"); setSelId(null); }} className={"flex items-center gap-1 " + (recTab === "new" ? "text-violet-700" : "text-slate-400")}>New {newCount > 0 && <span className="rounded-full bg-violet-600 px-1.5 text-[11px] text-white">{newCount}</span>}</button>
            <button onClick={() => { setRecTab("reviewed"); setSelId(null); }} className={recTab === "reviewed" ? "text-violet-700" : "text-slate-400"}>Reviewed</button>
          </div>
          {!forTab.length && <div className="px-4 py-16 text-center text-sm text-slate-400">{recTab === "new" ? "No new action items 🎉" : "Nothing reviewed yet."}</div>}
          {forTab.map((r) => (
            <button key={r.m.id} onClick={() => setSelId(r.m.id)} className={"block w-full border-b border-slate-100 px-4 py-3 text-left transition " + ((cur && cur.m.id === r.m.id) ? "bg-violet-50/60" : "hover:bg-slate-50")}>
              <div className="flex items-center justify-between gap-2"><span className="truncate text-sm font-semibold text-slate-800">{r.m.title}</span><span className="flex shrink-0 items-center gap-1 text-[12px] text-slate-500"><Zap size={12} className="text-violet-400" /> {r.items.length}</span></div>
              <div className="mt-1 flex items-center gap-1 text-[12px] text-slate-400"><Calendar size={11} /> {fmtDateShort(r.m.date)} · {r.m.timeStart}</div>
            </button>
          ))}
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {!cur ? (
            <div className="flex h-full items-center justify-center text-center text-sm text-slate-400">{recTab === "new" ? "All action items handled 🎉" : "Reviewed action items will show here."}</div>
          ) : (
            <>
              <div className="mb-4 flex items-center gap-2"><button onClick={() => onOpen(cur.m.id)} className="text-lg font-bold text-slate-900 hover:text-violet-700">{cur.m.title}</button><span className="flex items-center gap-1 rounded bg-violet-50 px-2 py-0.5 text-[12px] font-semibold text-violet-700"><Zap size={12} /> {cur.items.length}</span></div>
              <div className="space-y-4">
                {cur.items.map((a) => { const q = quoteFor(cur.m, a); return (
                  <div key={a.idx} className="rounded-2xl border border-slate-200 bg-white p-5">
                    <div className="mb-3 flex items-center justify-between">
                      <span className="flex items-center gap-2 text-sm font-semibold text-slate-800"><CheckCircle2 size={16} className="text-violet-500" /> {isMe(a.owner, user) ? "Action item for you" : "Action item"}</span>
                      {recTab === "new" ? (
                        <div className="flex gap-2">
                          <button onClick={() => { mark(a.mid, a.idx, "ack"); toast("Acknowledged"); }} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50"><ThumbsUp size={14} /> Acknowledge</button>
                          <button onClick={() => { mark(a.mid, a.idx, "ignore"); toast("Ignored"); }} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-rose-600 hover:bg-rose-50"><X size={14} /> Ignore</button>
                        </div>
                      ) : (
                        <button onClick={() => { mark(a.mid, a.idx, null); toast("Moved back to New"); }} className="text-[13px] font-medium text-violet-600 hover:text-violet-700">Undo</button>
                      )}
                    </div>
                    <div className="flex items-start gap-4">
                      <div className="flex-1">
                        <p className="text-sm text-slate-700">{a.owner ? <b>{a.owner}: </b> : ""}{a.task}{a.due ? <span className="text-slate-400"> · due {a.due}</span> : ""}</p>
                        {q && <><p className="mt-2 text-[12px] font-semibold text-slate-500">More details</p><p className="text-[13px] text-slate-500">{q.speaker}: "{q.text}"</p></>}
                      </div>
                      {cur.m.video && a.at != null && <VideoThumb src={cur.m.video} source={cur.m.source} poster={cur.m.cover_url} at={a.at} size={120} rounded="rounded-xl" showBadge={false} hoverPlay={false} onClick={() => onOpen(cur.m.id)} />}
                    </div>
                  </div>
                ); })}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/* ============================ INTEGRATIONS ======================= */
// Reusable connect form for a webhook/Notion-token integration -> POST /api/integrations.
function ConnectIntegrationModal({ item, onClose, onSaved }) {
  const [a, setA] = useState(""); const [b, setB] = useState(""); const [auto, setAuto] = useState(true); const [busy, setBusy] = useState(false);
  const kind = item.kind;
  const save = async () => {
    const config = kind === "notion" ? { token: a.trim(), parent: b.trim(), autoPush: auto } : { url: a.trim(), autoPush: auto };
    if (!(config.url || config.token)) { toast("Pegá la URL / token primero"); return; }
    setBusy(true);
    try { const r = await fetch("/api/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: item.key, config }) }); if (!r.ok) throw 0; toast(item.name + " connected"); onSaved(item.key); onClose(); }
    catch (e) { toast("No se pudo conectar"); }
    setBusy(false);
  };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50">{item.icon}</span><h3 className="text-base font-bold text-slate-900">Connect {item.name}</h3><button onClick={onClose} className="ml-auto text-slate-400 hover:text-slate-700"><X size={18} /></button></div>
        {kind === "notion" ? (
          <>
            <label className="text-[12px] font-medium text-slate-500">Notion integration token</label>
            <input value={a} onChange={(e) => setA(e.target.value)} placeholder="secret_…" className="mb-3 mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
            <label className="text-[12px] font-medium text-slate-500">Parent page ID</label>
            <input value={b} onChange={(e) => setB(e.target.value)} placeholder="32-char page id" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">Free: create an integration at notion.so/my-integrations, share a page with it, paste the token + page ID.</p>
          </>
        ) : (
          <>
            <label className="text-[12px] font-medium text-slate-500">{kind === "slack" ? "Slack Incoming Webhook URL" : "Webhook URL"}</label>
            <input value={a} onChange={(e) => setA(e.target.value)} placeholder="https://…" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
            <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{kind === "slack" ? "Free Slack Incoming Webhook (api.slack.com/messaging/webhooks)." : item.key === "webhooks" ? "Any endpoint that accepts a POST (Discord, your server)." : `Free Zapier/Make webhook that creates the ${item.name} record.`}</p>
          </>
        )}
        <button onClick={() => setAuto((v) => !v)} className="mt-3 flex items-center gap-2 text-[13px] text-slate-600">
          <span className={"flex h-4 w-4 items-center justify-center rounded border " + (auto ? "border-violet-600 bg-violet-600" : "border-slate-300")}>{auto && <Check size={11} className="text-white" />}</span> Auto-send new reports here when they're ready
        </button>
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={busy} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-60">Connect</button>
        </div>
      </div>
    </div>
  );
}

function IntegrationsView({ onAsk }) {
  const [conn, setConn] = useState({});   // backend connection state per key
  const [cfg, setCfg] = useState(null);    // integration being configured
  const load = () => fetch("/api/integrations").then((r) => (r.ok ? r.json() : {})).then((d) => setConn(d.connected || {})).catch(() => {});
  useEffect(() => { load(); }, []);
  const disconnect = async (it) => { try { await fetch("/api/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: it.key, config: null }) }); } catch (e) {} setConn((c) => ({ ...c, [it.key]: false })); toast(it.name + " disconnected"); };
  const Group = ({ title, desc, items }) => (
    <div>
      <div className="text-sm font-bold text-slate-800">{title}</div>
      {desc && <p className="mb-2 text-[13px] text-slate-500">{desc}</p>}
      <div className="mt-2 rounded-xl border border-slate-200 bg-white">
        {items.map((it) => {
          const isOn = it.oauth ? true : !!conn[it.key];
          return (
            <div key={it.name} className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 last:border-0">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-base">{it.icon}</div>
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-800">{it.name}{it.soon && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-400">SOON</span>}</div>
                  {isOn ? <div className="text-[12px] font-medium text-emerald-600">Connected</div> : <div className="text-[12px] text-slate-400">{it.desc}</div>}
                </div>
              </div>
              {it.soon ? <span className="text-[12px] text-slate-300">Coming soon</span>
                : it.oauth ? <span className="rounded-lg border border-slate-200 px-4 py-1.5 text-[13px] font-medium text-slate-400">Connected</span>
                : isOn ? <button onClick={() => disconnect(it)} className="rounded-lg border border-violet-300 px-4 py-1.5 text-[13px] font-semibold text-violet-700 hover:bg-violet-50">Disconnect</button>
                : <button onClick={() => setCfg(it)} className="rounded-lg bg-violet-600 px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500">Connect</button>}
            </div>
          );
        })}
      </div>
    </div>
  );
  return (
    <>
      <SectionTop title="Integrations" onAsk={onAsk} />
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-3xl space-y-6">
          <SecHead icon={LayoutGrid} title="Integrations" desc="Manage and connect external tools and services to OctoMeet." />
          <Group title="Calendar & Meetings" desc="Allow OctoMeet to join your meetings and automatically generate summaries." items={[
            { name: "Google Calendar", icon: <BrandIcon name="googleCalendar" />, oauth: true },
            { name: "Google Meet", icon: <BrandIcon name="googleMeet" />, oauth: true },
            { name: "Outlook Calendar", icon: <BrandIcon name="outlook" />, desc: "Connect your calendar", soon: true },
          ]} />
          <ZoomConnection lang={CUR_LANG} icon={<BrandIcon name="zoom" />} />
          <Group title="Apps" desc="Push your reports + action items into the tools you use. Free via incoming webhooks / Notion token." items={[
            { name: "Octomeet Web Extension", icon: <BrandIcon name="extension" />, oauth: true },
            { name: "Slack", icon: <BrandIcon name="slack" />, key: "slack", kind: "slack", desc: "Push reports to a channel" },
            { name: "Notion", icon: <BrandIcon name="notion" />, key: "notion", kind: "notion", desc: "Send reports to a Notion page" },
            { name: "Webhooks", icon: <BrandIcon name="mcp" />, key: "webhooks", kind: "webhook", desc: "POST reports to any endpoint" },
            { name: "Confluence", icon: <LayoutGrid size={16} className="text-sky-600" />, key: "confluence", kind: "webhook", desc: "Via a Zapier/Make webhook" },
            { name: "Asana", icon: <BrandIcon name="asana" />, desc: "Create tasks from action items", soon: true },
          ]} />
          <Group title="CRM" desc="Sync meeting context to your CRM (via a free Zapier/Make webhook)." items={[
            { name: "HubSpot", icon: <BrandIcon name="hubspot" />, key: "hubspot", kind: "webhook", desc: "Log meetings to HubSpot" },
            { name: "Salesforce", icon: <BrandIcon name="salesforce" />, key: "salesforce", kind: "webhook", desc: "Log meetings to Salesforce" },
          ]} />
          <Group title="AI" desc="Programmatically access meeting context." items={[
            { name: "Anthropic Claude", icon: <BrandIcon name="claude" />, desc: "Powering your reports", oauth: true },
            { name: "OpenAI ChatGPT", icon: <BrandIcon name="openai" />, desc: "Connect ChatGPT", soon: true },
            { name: "MCP Server", icon: <BrandIcon name="mcp" />, desc: "Model Context Protocol", soon: true },
            { name: "API", icon: <BrandIcon name="api" />, desc: "Build with the OctoMeet API", soon: true },
          ]} />
        </div>
      </div>
      {cfg && <ConnectIntegrationModal item={cfg} onClose={() => setCfg(null)} onSaved={() => load()} />}
    </>
  );
}

/* ============================ MEETING POLICY ===================== */
const DEFAULT_POLICY = { autoJoin: true, recording: true, consent: true, affective: true, externalShare: false, lockMembers: false, which: "all", who: "any", retention: "90", notetakerName: "OctoMeet AI" };
function MeetingPolicyView({ onAsk, user }) {
  const domain = String(user?.email || "").split("@")[1] || "your domain";
  const [orgLock, setOrgLock] = useState(null);
  const [p, setP] = useState(DEFAULT_POLICY);
  const [capture, setCapture] = useState({ mode: "bot", source: "user", waitMin: 2 });
  const [botGuest, setBotGuest] = useState(null); // { granted, enabled, email } from /api/settings
  // Single source of truth = the DB (so the auto-join cron + bot honor it). Falls back to the
  // local copy while the request is in flight.
  useEffect(() => {
    (async () => { const saved = await store.get(POLICY_KEY, null); if (saved) setP((s) => ({ ...s, ...saved })); })();
    fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).then((d) => { if (d && d.bot_guest) setBotGuest(d.bot_guest); if (d && d.capture_mode) setCapture({ mode: d.capture_mode, source: d.capture_mode_source || "user", waitMin: d.hybrid_wait_min || 2 }); if (d && d.org_locked) setOrgLock({ name: d.notetaker_name || "", org: d.org_name || "" }); if (d && d.policy && Object.keys(d.policy).length) setP((s) => ({ ...DEFAULT_POLICY, ...s, ...d.policy })); else if (d) setP((s) => ({ ...s, autoJoin: d.auto_join !== false, notetakerName: d.notetaker_name || s.notetakerName })); }).catch(() => {});
  }, []);
  const set1 = (k, v) => setP((s) => {
    const next = { ...s, [k]: v };
    store.set(POLICY_KEY, next);
    fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ policy: next }) }).then(() => toast("Policy saved")).catch(() => toast("Policy saved locally"));
    return next;
  });
  const which = p.which, who = p.who, retention = p.retention;
  return (
    <>
      <SectionTop title="Meeting Policy" onAsk={onAsk} />
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-2xl space-y-5">
          <SecHead icon={ShieldCheck} title={tr("meetingPolicyHead")} desc={tr("meetingPolicyDesc")} />
          <div className="rounded-lg bg-violet-50 p-3 text-[13px] text-violet-700">{tr("policyDefaultsNote").replace("octomeet.ai", domain)}</div>

          <div className="text-sm font-bold text-slate-800">Auto-Join</div>
          <ToggleRow title={tr("autoJoinMeetings")} desc="Octomeet automatically joins scheduled meetings from connected calendars." on={p.autoJoin} onChange={(v) => set1("autoJoin", v)}>
            {p.autoJoin && (
              <div className="mt-3 space-y-3">
                <div>
                  <div className="mb-1 text-[13px] font-semibold text-slate-700">Which meetings</div>
                  <Radio label="All calendar events" desc="Join every meeting on members' calendars" def checked={which === "all"} onClick={() => set1("which", "all")} />
                  <Radio label="Events the member is hosting" desc="Only join meetings the member created or owns" checked={which === "host"} onClick={() => set1("which", "host")} />
                </div>
                <div>
                  <div className="mb-1 text-[13px] font-semibold text-slate-700">Who's invited</div>
                  <Radio label="Any participants" desc="Join regardless of who is invited" def checked={who === "any"} onClick={() => set1("who", "any")} />
                  <Radio label="Internal only" desc={"Only when all invitees are @" + domain} checked={who === "internal"} onClick={() => set1("who", "internal")} />
                </div>
              </div>
            )}
          </ToggleRow>

          <div className="text-sm font-bold text-slate-800">{tr("captureHead")}</div>
          <CaptureModeCard mode={capture.source === "org" ? capture.mode : (p.captureMode || capture.mode)} waitMin={capture.waitMin} lockedBy={capture.source === "org"}
            onChange={(v) => { set1("captureMode", v); setCapture((c) => ({ ...c, mode: v })); }} />
          {botGuest && (
            <ToggleRow title={tr("botGuestSwitch")} desc={tf("botGuestDesc", { email: botGuest.email })} on={botGuest.granted && botGuest.enabled}
              onChange={(v) => {
                if (v && !botGuest.granted) { // turning it on needs the calendar consent first: save, then go ask Google
                  const next = { ...p, botGuest: true }; setP(next); store.set(POLICY_KEY, next);
                  fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ policy: next }) })
                    .catch(() => {}).finally(() => { window.location.href = BOTGUEST_GRANT_URL; });
                  return;
                }
                set1("botGuest", v); setBotGuest((g) => ({ ...g, enabled: v }));
              }}>
              {!botGuest.granted && <p className="mt-1.5 text-[12px] text-slate-500">{tr("botGuestNeedsGrant")} <a href={BOTGUEST_GRANT_URL} className="font-semibold text-violet-600 hover:underline">{tr("botGuestAllow")}</a></p>}
            </ToggleRow>
          )}

          <div className="text-sm font-bold text-slate-800">{tr("recordingData")}</div>
          <ToggleRow title={tr("allowRecordingTranscription")} desc="Let Octomeet record and transcribe meetings for reports." on={p.recording} onChange={(v) => set1("recording", v)} />
          <ToggleRow title={tr("requireConsent")} desc="Announce and require consent before recording starts." on={p.consent} onChange={(v) => set1("consent", v)} />
          <ToggleRow title="Affective metrics" desc="Allow engagement, sentiment, charisma and bias scoring across the org." on={p.affective} onChange={(v) => set1("affective", v)} />
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-sm font-semibold text-slate-800">{tr("dataRetention")}</div>
            <p className="mb-2 text-[13px] text-slate-500">{tr("dataRetentionDesc")}</p>
            <select value={retention} onChange={(e) => set1("retention", e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400">
              <option value="30">{tr("days30")}</option><option value="90">90 days</option><option value="365">1 year</option><option value="forever">{tr("keepForever")}</option>
            </select>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-sm font-semibold text-slate-800">{tr("notetakerDisplayName")}</div>
            <p className="mb-2 text-[13px] text-slate-500">{tr("notetakerNameDesc")}</p>
            <input value={orgLock !== null ? orgLock.name : p.notetakerName} disabled={orgLock !== null} onChange={(e) => set1("notetakerName", e.target.value)} placeholder="OctoMeet AI" className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400 disabled:bg-slate-50 disabled:text-slate-500" />
            {orgLock !== null && <p className="mt-1.5 text-[12px] text-slate-400">{tf("orgLockedName", { org: orgLock.org })}</p>}
          </div>

          <div className="text-sm font-bold text-slate-800">{tr("permissions")}</div>
          <ToggleRow title={tr("allowExternalSharing")} desc={"Members can share reports with people outside " + domain + "."} on={p.externalShare} onChange={(v) => set1("externalShare", v)} />
          <ToggleRow title={tr("lockSettingsMembers")} desc="Members cannot override these workspace defaults." on={p.lockMembers} onChange={(v) => set1("lockMembers", v)} />
        </div>
      </div>
    </>
  );
}

/* ============================ LOGIN / AUTH ======================= */
function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden>
      <path fill="#4285F4" d="M17.64 9.2c0-.637-.057-1.251-.164-1.84H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" />
      <path fill="#34A853" d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" />
      <path fill="#FBBC05" d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" />
      <path fill="#EA4335" d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" />
    </svg>
  );
}
function MicrosoftIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 21 21" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" /><rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" /><rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}
function AppleIcon() {
  return (
    <svg width="16" height="18" viewBox="0 0 24 24" fill="#000" aria-hidden>
      <path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.54 4.09zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" />
    </svg>
  );
}
// Official-style brand logos (inline SVG) for integrations.
function BrandIcon({ name, size = 20 }) {
  const s = { width: size, height: size, viewBox: "0 0 24 24", "aria-hidden": true };
  switch (name) {
    case "google": return <span style={{ display: "inline-flex" }}><GoogleIcon /></span>;
    case "microsoft": return <span style={{ display: "inline-flex" }}><MicrosoftIcon /></span>;
    case "apple": return <span style={{ display: "inline-flex" }}><AppleIcon /></span>;
    case "googleCalendar": return (
      <svg {...s}><rect x="4.5" y="4.5" width="15" height="15" rx="2.5" fill="#fff" stroke="#DADCE0" /><path d="M4.5 7a2.5 2.5 0 0 1 2.5-2.5h1.5v15H7A2.5 2.5 0 0 1 4.5 17z" fill="#4285F4" opacity=".12" /><text x="12.2" y="15.6" textAnchor="middle" fontFamily="Arial" fontSize="8.5" fontWeight="700" fill="#4285F4">31</text></svg>
    );
    case "googleMeet": return (
      <svg width={size} height={size} viewBox="0 0 87 72" aria-hidden style={{ display: "block" }}>
        <path fill="#00832d" d="M49.5 36l8.53 9.75 11.47 7.33 2-17.02L69.5 19.42 58 25.65z" />
        <path fill="#0066da" d="M0 51.5V66c0 3.315 2.685 6 6 6h14.5l3-10.96-3-9.54-9.95-3z" />
        <path fill="#e94235" d="M20.5 0L0 20.5l10.55 2.96 9.95-2.96 2.96-9.41z" />
        <path fill="#2684fc" d="M20.5 20.5H0v31h20.5z" />
        <path fill="#00ac47" d="M82.6 8.68L69.5 19.42v33.66l13.13 10.73c1.96 1.6 4.87.2 4.87-2.3V10.98c0-2.5-2.91-3.9-4.9-2.3z" />
        <path fill="#00ac47" d="M49.5 36v15.5h-29V72h43c3.315 0 6-2.685 6-6V53.08z" />
        <path fill="#ffba00" d="M63.5 0h-43v20.5h29V36l20-16.58V6c0-3.315-2.685-6-6-6z" />
      </svg>
    );
    case "outlook": return (
      <svg {...s}><rect x="3" y="5" width="18" height="14" rx="2.5" fill="#0F6CBD" /><path d="M11 8h8v8h-8z" fill="#fff" opacity=".25" /><ellipse cx="8" cy="12" rx="3.2" ry="3.6" fill="#fff" /><ellipse cx="8" cy="12" rx="1.4" ry="1.7" fill="#0F6CBD" /></svg>
    );
    case "zoom": return (
      <svg {...s}><rect width="24" height="24" rx="6" fill="#2D8CFF" /><path d="M6 9.5A1.5 1.5 0 0 1 7.5 8h5A1.5 1.5 0 0 1 14 9.5v5A1.5 1.5 0 0 1 12.5 16h-5A1.5 1.5 0 0 1 6 14.5zM15 10.5l3-2v7l-3-2z" fill="#fff" /></svg>
    );
    case "teams": return (
      <svg {...s}><rect width="24" height="24" rx="6" fill="#5059C9" /><circle cx="16" cy="8" r="2.2" fill="#fff" opacity=".85" /><rect x="6" y="8" width="9" height="9" rx="1.5" fill="#fff" /><text x="10.5" y="15" textAnchor="middle" fontFamily="Arial" fontSize="7" fontWeight="700" fill="#5059C9">T</text></svg>
    );
    case "slack": return (
      <svg {...s}><path d="M9 13.5a1.6 1.6 0 1 1-1.6-1.6H9z" fill="#E01E5A" /><path d="M9.8 13.5a1.6 1.6 0 0 1 3.2 0v4a1.6 1.6 0 1 1-3.2 0z" fill="#E01E5A" /><path d="M10.5 9a1.6 1.6 0 1 1 1.6-1.6V9z" fill="#36C5F0" /><path d="M10.5 9.8a1.6 1.6 0 0 1 0 3.2h-4a1.6 1.6 0 1 1 0-3.2z" fill="#36C5F0" /><path d="M15 10.5a1.6 1.6 0 1 1 1.6 1.6H15z" fill="#2EB67D" /><path d="M14.2 10.5a1.6 1.6 0 0 1-3.2 0v-4a1.6 1.6 0 1 1 3.2 0z" fill="#2EB67D" /><path d="M13.5 15a1.6 1.6 0 1 1-1.6 1.6V15z" fill="#ECB22E" /><path d="M13.5 14.2a1.6 1.6 0 0 1 0-3.2h4a1.6 1.6 0 1 1 0 3.2z" fill="#ECB22E" /></svg>
    );
    case "hubspot": return (
      <svg {...s} fill="#FF7A59"><circle cx="10" cy="14.5" r="4.3" fill="none" stroke="#FF7A59" strokeWidth="2.2" /><circle cx="17" cy="7" r="2.2" /><path d="M15.4 8.4 12 11.5" stroke="#FF7A59" strokeWidth="2.2" /><circle cx="17" cy="7" r="0.1" /></svg>
    );
    case "salesforce": return (
      <svg {...s}><path d="M10 7.5a3 3 0 0 1 5.4-.6 3.2 3.2 0 0 1 4 3.4 3 3 0 0 1-1.4 5.7H7.5A3.5 3.5 0 0 1 6.6 9 3 3 0 0 1 10 7.5z" fill="#00A1E0" /></svg>
    );
    case "notion": return (
      <svg {...s}><rect x="4" y="4" width="16" height="16" rx="3" fill="#fff" stroke="#111" strokeWidth="1.3" /><path d="M9 16V9l6 7V9" stroke="#111" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg>
    );
    case "asana": return (
      <svg {...s} fill="#F06A6A"><circle cx="12" cy="7.5" r="3" /><circle cx="7.5" cy="15" r="3" /><circle cx="16.5" cy="15" r="3" /></svg>
    );
    case "zapier": return (
      <svg {...s}><g stroke="#FF4F00" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14M7 7l10 10M17 7 7 17" /></g></svg>
    );
    case "claude": return (
      <svg {...s}><rect width="24" height="24" rx="6" fill="#D97757" /><g stroke="#fff" strokeWidth="1.7" strokeLinecap="round"><path d="M12 6.5v11M6.5 9l11 6M17.5 9l-11 6" /></g></svg>
    );
    case "openai": return (
      <svg {...s}><rect width="24" height="24" rx="6" fill="#111" /><path d="M12 7.5a3 3 0 0 1 3 3v3a3 3 0 0 1-6 0v-3a3 3 0 0 1 3-3z" fill="none" stroke="#fff" strokeWidth="1.4" /></svg>
    );
    case "mcp": return <span style={{ display: "inline-flex" }}><Link2 size={size - 2} className="text-violet-500" /></span>;
    case "api": return <span className="text-[12px] font-bold text-slate-600">{"{ }"}</span>;
    case "extension": return <span style={{ display: "inline-flex" }}><OctoLogo size={size} /></span>;
    default: return <span style={{ display: "inline-flex" }}><LayoutGrid size={size - 2} className="text-slate-400" /></span>;
  }
}

function LoginView({ onLogin, onGoogle }) {
  const [mode, setMode] = useState("signin");
  const [email, setEmail] = useState("");
  const [tip, setTip] = useState(false);
  const signup = mode === "signup";
  const [authError, setAuthError] = useState("");
  useEffect(() => {
    try {
      const e = new URLSearchParams(window.location.search).get("auth_error");
      if (e) { setAuthError(e); window.history.replaceState({}, "", window.location.pathname); }
    } catch (er) { /* ignore */ }
  }, []);
  // Google is the only real sign-in (the account's calendar is how meetings are found). The demo-only
  // providers and the email box were removed so nobody lands in sample data by mistake.
  const authMsg = authError === "account_not_allowed" ? tr("authNotAllowed") : tr("authFailed") + " (" + authError + ")";
  return (
    <div className="rai-body flex min-h-screen w-full items-center justify-center bg-[#F4F5FA] px-4">
      <StyleInject />
      <div className="w-full max-w-sm py-10">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3"><OctoLogo size={56} /></div>
          <h1 className="text-2xl font-bold text-slate-900">{signup ? tr("createAccountTitle") : tr("signInTitle")}</h1>
          <p className="mt-1 text-sm text-slate-500">{signup ? tr("signupSubtitle") : tr("signinSubtitle")}</p>
        </div>
        {authError && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] text-rose-700">
            <AlertTriangle size={16} className="mt-0.5 shrink-0" /> <span role="alert">{authMsg}</span>
          </div>
        )}
        <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <button onClick={onGoogle} className="flex w-full items-center justify-center gap-2.5 rounded-lg border border-slate-200 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 hover:shadow-sm">
            <span className="flex w-5 justify-center"><GoogleIcon /></span> {tr("continueWithGoogle")}
          </button>
          <p className="text-center text-[12px] leading-relaxed text-slate-500">{tr("pilotAccessNote")}</p>
        </div>

        <div className="mt-4 text-center text-[13px] text-slate-500">
          {signup
            ? <>Already have an account? <button onClick={() => setMode("signin")} className="font-semibold text-violet-600">Sign in</button></>
            : <>{tr("newToOctomeet")} <button onClick={() => setMode("signup")} className="font-semibold text-violet-600">{tr("createAnAccountLink")}</button></>}
        </div>

        <div className="relative mt-6 flex justify-center">
          <button onMouseEnter={() => setTip(true)} onMouseLeave={() => setTip(false)} className="text-[13px] font-medium text-violet-600 underline">{tr("whyCalendarAccess")}</button>
          {tip && (
            <div className="absolute bottom-full left-1/2 z-10 mb-2 w-72 -translate-x-1/2 rounded-xl border border-slate-200 bg-white p-4 text-left shadow-2xl">
              <div className="text-sm font-bold text-slate-800">{tr("calendarWhyTitle")}</div>
              <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{tr("calendarWhyBody")}</p>
            </div>
          )}
        </div>

        <p className="mt-5 text-center text-[11px] leading-relaxed text-slate-400">
          {tr("legalAgreePrefix")} <a href="/terms" target="_blank" rel="noopener" className="text-violet-500 underline">{tr("termsOfService")}</a> {tr("legalAnd")} <a href="/privacy" target="_blank" rel="noopener" className="text-violet-500 underline">{tr("privacyPolicy")}</a>.
        </p>
      </div>
    </div>
  );
}

/* ============================ SUPPORT / LOGOUT ==================== */
function SupportView({ onBack }) {
  const cards = [
    { icon: FileText, title: tr("helpCenter"), desc: "Browse guides and articles." },
    { icon: MessageSquareText, title: tr("chatWithUs"), desc: "Get help from our support team." },
    { icon: Mail, title: "Email support", desc: "hello@octoplusteam.com" },
    { icon: Sparkles, title: tr("whatsNew"), desc: "Latest features and updates." },
  ];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
        <button onClick={onBack}><ChevronLeft size={18} className="text-slate-400" /></button>
        <h1 className="text-lg font-bold text-slate-900">{tr("support")}</h1>
      </div>
      <div className="mx-auto max-w-3xl px-6 py-8">
        <h2 className="text-xl font-bold text-slate-900">{tr("howCanWeHelp")}</h2>
        <p className="mt-1 text-sm text-slate-500">Find answers, contact us, or send feedback.</p>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {cards.map((c) => (
            <button key={c.title} onClick={() => { if (c.title === "Email support") { window.location.href = "mailto:hello@octoplusteam.com"; } else { toast(c.title + " - coming soon"); } }} className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-left transition hover:border-violet-300 hover:shadow-sm">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-500"><c.icon size={18} /></div>
              <div><div className="text-sm font-semibold text-slate-800">{c.title}</div><div className="text-[13px] text-slate-500">{c.desc}</div></div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
function LogoutView({ onCancel, onLogout }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
      <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-50 text-rose-500"><LogOut size={26} /></div>
      <h2 className="text-xl font-bold text-slate-800">{tr("logoutConfirmTitle")}</h2>
      <p className="mt-1 max-w-sm text-sm text-slate-500">{tr("logoutConfirmDesc")}</p>
      <div className="mt-5 flex gap-3">
        <button onClick={onCancel} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
        <button onClick={onLogout} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700">{tr("logout")}</button>
      </div>
    </div>
  );
}

/* ============================ PLANS / PRICING ===================== */
function PlanBillingView({ onBack, onComparePlans, user }) {
  const planName = (user && user.plan && user.plan[0] ? user.plan[0].toUpperCase() + user.plan.slice(1) : "Enterprise");
  const history = [
    { date: "Jun 4, 2026", period: "Jun 4 - Jul 4, 2026" },
    { date: "May 4, 2026", period: "May 4 - Jun 4, 2026" },
    { date: "Apr 4, 2026", period: "Apr 4 - May 4, 2026" },
    { date: "Mar 4, 2026", period: "Mar 4 - Apr 4, 2026" },
  ];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
        <button onClick={onBack}><ChevronLeft size={18} className="text-slate-400" /></button>
        <h1 className="text-lg font-bold text-slate-900">{tr("planBilling")}</h1>
      </div>
      <div className="mx-auto max-w-5xl px-6 py-6">
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Current Plan */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">{tr("currentPlan")}</h2>
              <button onClick={onComparePlans} className="flex items-center gap-1 text-[13px] font-semibold text-violet-600 hover:text-violet-800">{tr("comparePlans")} <ArrowDown size={13} className="-rotate-90" /></button>
            </div>
            <div className="flex items-center gap-2"><span className="text-xl font-bold text-slate-900">{planName}</span><span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-bold text-emerald-700">Monthly</span></div>
            <p className="mt-1 text-[13px] text-slate-500">Next invoice July 4, 2026. ($29.75)</p>
            <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
              <button onClick={onComparePlans} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("changePlan")}</button>
              <button onClick={() => toast("Create a Workspace - coming soon")} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("createWorkspace")}</button>
              <button onClick={() => { if (window.confirm(tr("cancelPlanConfirm"))) toast("Plan cancellation requested"); }} className="rounded-lg px-4 py-2 text-[13px] font-semibold text-rose-600 hover:bg-rose-50">{tr("cancelPlan")}</button>
            </div>
          </div>
          {/* License Usage */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-bold text-slate-900">{tr("licenseUsage")}</h2>
            <p className="text-sm text-slate-600">1 of 1 license is in use</p>
            <div className="mt-2 h-2 w-full rounded-full bg-slate-100"><div className="h-2 rounded-full bg-violet-600" style={{ width: "100%" }} /></div>
            <button onClick={() => toast("Add licenses - coming soon")} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("addLicenses")}</button>
          </div>
          {/* File Upload Credits */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-bold text-slate-900">{tr("fileUploadCredits")}</h2>
            <div className="flex gap-8">
              <div><div className="text-[12px] text-slate-400">Monthly credits</div><div className="text-xl font-bold text-slate-900">200 minutes</div></div>
              <div><div className="text-[12px] text-slate-400">Purchased credits</div><div className="text-xl font-bold text-slate-900">0 minutes</div></div>
            </div>
            <p className="mt-1 text-[12px] text-slate-400">Resets Jul 1, 2026</p>
            <button onClick={() => toast("Buy file upload credits - coming soon")} className="mt-4 rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("buyUploadCredits")}</button>
          </div>
          {/* Payment Method */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="mb-3 text-base font-bold text-slate-900">{tr("paymentMethod")}</h2>
            <div className="flex items-center justify-between rounded-xl border border-slate-100 p-3">
              <span className="flex items-center gap-2 text-sm text-slate-700">Visa ending in 9878 <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">Default</span></span>
              <span className="text-[13px] text-slate-400">Expires 1/2030</span>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <button onClick={() => toast("Update payment method - coming soon")} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("updatePaymentMethod")}</button>
              <button onClick={() => toast("Add Tax ID - coming soon")} className="flex items-center gap-1 rounded-lg border border-slate-200 px-4 py-2 text-[13px] font-semibold text-violet-600 hover:bg-slate-50"><Plus size={14} /> Add Tax ID</button>
            </div>
          </div>
        </div>
        {/* Billing History */}
        <h2 className="mb-2 mt-7 text-base font-bold text-slate-900">{tr("billingHistory")}</h2>
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="grid grid-cols-[1fr_1.4fr_0.6fr_1fr_40px] border-b border-slate-200 px-4 py-2.5 text-[12px] font-semibold uppercase tracking-wide text-slate-400">
            <div>{tr("invoiceDate")}</div><div>{tr("description")}</div><div>Qty</div><div>{tr("billingPeriod")}</div><div></div>
          </div>
          {history.map((h) => (
            <div key={h.date} className="grid grid-cols-[1fr_1.4fr_0.6fr_1fr_40px] items-center border-b border-slate-100 px-4 py-3 text-[13px] text-slate-600 last:border-0">
              <div>{h.date}</div><div>{planName} Plan</div><div>1</div><div>{h.period}</div>
              <div className="flex justify-end gap-2 text-[12px] font-semibold text-violet-600">
                <button onClick={() => toast("Opening invoice…")}>Invoice</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PlansView({ onBack, plan: currentPlan }) {
  const [annual, setAnnual] = useState(true);
  const [busy, setBusy] = useState("");
  const cur = String(currentPlan || "free").toLowerCase();
  const checkout = async (key) => {
    setBusy(key);
    try {
      const r = await fetch("/api/billing/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ plan: key, interval: annual ? "year" : "month" }) });
      const d = await r.json();
      if (d.url) { window.location.href = d.url; return; }
      throw new Error(d.error || "checkout failed");
    } catch (e) { toast("Couldn't start checkout - try again"); setBusy(""); }
  };
  const plans = [
    { key: "free", name: "Free", monthly: "$0", annual: "$0", note: "Always free, no credit card",
      features: ["5 recording hrs / month", "60-minute meetings", "Full AI report, scores & coaching", "Ask Octo (AI search)", "Recommendations & Meeting Policy", "16+ languages", "Mobile & desktop apps"] },
    { key: "starter", name: "Starter", monthly: "$29", annual: "$23", note: "per seat / month",
      features: ["Everything in Free", "Unlimited recording", "4-hour max meetings", "15 AI docs & 10 decks / month", "20-language AI dubbing (pay-per-use)", "Free viewer seats", "Calendar auto-join"] },
    { key: "pro", name: "Pro", monthly: "$49", annual: "$39", note: "per seat / month", popular: true,
      features: ["Everything in Starter", "40 AI docs & 30 decks / month", "Priority processing", "Calendar browser extension"] },
    { key: "business", name: "Business", monthly: "$99", annual: "$79", note: "per seat / month · 3+ seats",
      features: ["Everything in Pro", "200 AI docs & 100 decks / month", "Team dashboards & benchmarking", "Admin controls + SSO-lite", "Shared folders / library", "1-year retention"] },
    { key: "enterprise", name: "Enterprise", monthly: "Custom", annual: "Custom", note: "5+ seats", contact: true,
      features: ["Everything in Business", "SSO/SAML + SCIM", "HIPAA & signed DPA", "Domain-wide capture", "Data residency", "Hot-standby joins", "Priority support"] },
  ];
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
        <button onClick={onBack}><ChevronLeft size={18} className="text-slate-400" /></button>
        <h1 className="text-lg font-bold text-slate-900">{tr("plansPricing2")}</h1>
      </div>
      <div className="mx-auto max-w-6xl px-6 py-8">
        <div className="mb-7 flex flex-col items-center text-center">
          <span className="rounded-full bg-violet-50 px-3 py-1 text-[12px] font-semibold capitalize text-violet-700">Your current plan: {cur}</span>
          <h2 className="mt-3 text-2xl font-bold text-slate-900">{tr("choosePlanHeading")}</h2>
          <div className="mt-4 inline-flex items-center rounded-lg border border-slate-200 bg-white p-1 text-sm">
            <button onClick={() => setAnnual(true)} className={"rounded-md px-3 py-1.5 font-medium transition " + (annual ? "bg-violet-600 text-white" : "text-slate-500")}>Annual <span className="text-[11px] opacity-80">-25%</span></button>
            <button onClick={() => setAnnual(false)} className={"rounded-md px-3 py-1.5 font-medium transition " + (!annual ? "bg-violet-600 text-white" : "text-slate-500")}>Monthly</button>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          {plans.map((p) => {
            const isCurrent = p.key === cur;
            return (
            <div key={p.key} className={"relative flex flex-col rounded-2xl border bg-white p-5 shadow-sm " + (p.popular ? "border-violet-400 ring-2 ring-violet-200" : "border-slate-200")}>
              {p.popular && <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-violet-600 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">{tr("mostPopular")}</span>}
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">{p.name}</h3>
                {isCurrent && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Current</span>}
              </div>
              <div className="mt-3 flex items-end gap-1">
                <span className="text-3xl font-extrabold text-slate-900">{annual ? p.annual : p.monthly}</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">{p.note}{annual && p.key !== "free" && !p.contact ? " · billed annually" : ""}</p>
              {isCurrent ? (
                <button disabled className="mt-4 cursor-default rounded-lg bg-slate-100 py-2.5 text-sm font-semibold text-slate-400">Current plan</button>
              ) : p.key === "free" ? (
                <button disabled className="mt-4 cursor-default rounded-lg bg-slate-100 py-2.5 text-sm font-semibold text-slate-400">Included</button>
              ) : p.contact ? (
                <button onClick={() => { window.location.href = "mailto:sales@octoplusteam.com?subject=OctoMeet%20Enterprise"; }} className="mt-4 rounded-lg bg-violet-600 py-2.5 text-sm font-semibold text-white hover:bg-violet-500">Contact sales</button>
              ) : (
                <button disabled={busy === p.key} onClick={() => checkout(p.key)} className="mt-4 rounded-lg bg-violet-600 py-2.5 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:opacity-60">{busy === p.key ? "Redirecting…" : "Choose " + p.name}</button>
              )}
              <ul className="mt-5 space-y-2">
                {p.features.map((f, i) => (
                  <li key={i} className="flex items-start gap-2 text-[12.5px] text-slate-600">
                    <Check size={14} className="mt-0.5 shrink-0 text-emerald-500" /> {f}
                  </li>
                ))}
              </ul>
            </div>
          );})}
        </div>
        <div className="mt-6 flex flex-col gap-4 rounded-2xl border border-violet-300 bg-gradient-to-br from-violet-50 via-white to-white p-5 shadow-sm md:flex-row md:items-center">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Sparkles size={16} className="text-violet-600" />
              <h3 className="text-base font-bold text-slate-900">{tr("liveCoachTitle")}</h3>
              <span className="rounded-full bg-violet-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">{tr("liveAddonPrice")}</span>
            </div>
            <p className="mt-1 text-[12.5px] text-slate-500">{tr("liveAddonNote")}</p>
            <ul className="mt-3 grid gap-1.5 sm:grid-cols-2">
              {["liveAddonF1", "liveAddonF2", "liveAddonF3", "liveAddonF4", "liveAddonF5"].map((k) => (
                <li key={k} className="flex items-start gap-2 text-[12.5px] text-slate-600"><Check size={14} className="mt-0.5 shrink-0 text-violet-500" /> {tr(k)}</li>
              ))}
            </ul>
          </div>
          <a href="mailto:sales@octoplusteam.com?subject=Octo%20Live%20Coach" className="shrink-0 rounded-lg bg-violet-600 px-4 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-violet-500">{tr("liveCoachGetAccess")}</a>
        </div>
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4 text-[12px] text-slate-500">
          <span className="font-semibold text-slate-600">Recording is unlimited on every paid plan.</span> Teammates who only watch recordings and read docs are free - you only pay for seats that record. Annual saves ~25% vs monthly.
        </div>
      </div>
    </div>
  );
}

/* ========================= ACCOUNT SETTINGS ======================= */
function ToggleRow({ title, desc, on, onChange, children }) {
  return (
    <div className="flex items-start justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
      <div className="min-w-0">
        <div className="text-sm font-semibold text-slate-800">{title}</div>
        {desc && <div className="mt-0.5 text-[13px] leading-relaxed text-slate-500">{desc}</div>}
        {children}
      </div>
      <Toggle on={on} onChange={onChange} />
    </div>
  );
}
function IntegRow({ name, brand, connectedAs, onConnect }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 last:border-0">
      <div className="flex items-center gap-3">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white"><BrandIcon name={brand} size={20} /></div>
        <div>
          <div className="text-sm font-semibold text-slate-800">{name}</div>
          {connectedAs && <div className="text-[12px] text-emerald-600">{connectedAs} is connected</div>}
        </div>
      </div>
      {connectedAs
        ? <button onClick={() => toast("Manage " + name)} className="rounded-lg border border-violet-300 px-4 py-1.5 text-[13px] font-semibold text-violet-700 hover:bg-violet-50">Manage</button>
        : <button onClick={onConnect || (() => toast("Connecting " + name + "…"))} className="rounded-lg bg-violet-600 px-4 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500">Connect</button>}
    </div>
  );
}

function EditableField({ label, value, onSave, placeholder }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value || "");
  useEffect(() => { setV(value || ""); }, [value]);
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 last:border-0">
      <span className="shrink-0 text-sm font-medium text-slate-700">{label}</span>
      {editing ? (
        <div className="flex items-center gap-2">
          <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder}
            onKeyDown={(e) => { if (e.key === "Enter") { onSave(v); setEditing(false); toast("Saved"); } if (e.key === "Escape") setEditing(false); }}
            className="w-56 rounded-lg border border-violet-300 px-2.5 py-1.5 text-sm outline-none focus:border-violet-500" />
          <button onClick={() => { onSave(v); setEditing(false); toast("Saved"); }} className="rounded-md bg-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-violet-500">Save</button>
          <button onClick={() => setEditing(false)} className="text-slate-400 hover:text-slate-600"><X size={15} /></button>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <span className={"text-sm " + (value ? "text-slate-700" : "italic text-slate-400")}>{value || placeholder || "Not provided"}</span>
          <button onClick={() => setEditing(true)} className="text-slate-300 transition hover:text-violet-500" title="Edit">✎</button>
        </div>
      )}
    </div>
  );
}

// GDPR "delete everything" control. Requires typing the exact account email, then calls
// /api/account/delete (which erases all rows across every table + revokes the Google token) and
// bounces to the logged-out home.
export function DangerZone({ email }) {
  const [confirming, setConfirming] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [deletionPending, setDeletionPending] = useState(false);
  const match = !!email && input.trim().toLowerCase() === String(email).toLowerCase();
  const del = async () => {
    if (!match || busy) return;
    setBusy(true);
    try {
      const result = await requestDeletion("/api/account/delete", { confirmEmail: input.trim() });
      setDeletionPending(result.pending);
      toast(deletionMessage(result, { lang: CUR_LANG, account: true }));
      if (result.pending) { setBusy(false); return; }
      setTimeout(() => { window.location.href = "/"; }, 800);
    } catch (e) { toast(CUR_LANG === "es" ? "No se pudo confirmar la eliminación de la cuenta. Reintentá." : "Account deletion could not be confirmed. Try again."); setBusy(false); }
  };
  return (
    <div className="rounded-xl border border-rose-200 bg-rose-50/40 p-5">
      <div className="flex items-center gap-2 text-sm font-bold text-rose-700"><AlertTriangle size={16} /> Danger zone</div>
      <p className="mt-1 text-[13px] text-slate-600">Permanently delete your account and <b>all</b> your data - meetings, recordings, transcripts, AI documents and settings. This cannot be undone.</p>
      {deletionPending && <p role="status" className="mt-3 text-sm text-slate-700">{deletionMessage({ pending: true }, { lang: CUR_LANG, account: true })}</p>}
      {!confirming ? (
        <button onClick={() => setConfirming(true)} className="mt-3 rounded-lg border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50">Delete my account</button>
      ) : (
        <div className="mt-3 space-y-2">
          <p className="text-[13px] text-slate-600">Type your email <span className="font-mono font-semibold text-slate-800">{email}</span> to confirm:</p>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={email} className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-rose-400" />
          <div className="flex gap-2">
            <button onClick={del} disabled={!match || busy} className={"rounded-lg px-4 py-2 text-sm font-semibold text-white " + (match && !busy ? "bg-rose-600 hover:bg-rose-500" : "cursor-not-allowed bg-rose-300")}>{busy ? "Requesting..." : deletionPending ? (CUR_LANG === "es" ? "Comprobar y completar eliminación" : "Check and complete deletion") : "Permanently delete"}</button>
            {!deletionPending && <button disabled={busy} onClick={() => { setConfirming(false); setInput(""); }} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50">Cancel</button>}
          </div>
        </div>
      )}
    </div>
  );
}

function AccountSettings({ onBack, lang, setLang, user, onOrgUpdated }) {
  const myDomain = String(user?.email || "").split("@")[1] || "your domain";
  const myFirst = String(user?.name || "").trim().split(/\s+/)[0] || String(user?.email || "My").split("@")[0];
  // Default from the real signed-in Google account (name / email / profile photo).
  const [profile, setProfile] = useState(() => ({ name: user?.name || "Your Name", jobTitle: "", roleLevel: "", department: "", email: user?.email || "you@company.com", photo: user?.picture || null }));
  // Keep in sync if the user object loads after this view mounts (and the user hasn't edited yet).
  useEffect(() => { if (user) setProfile((p) => ({ ...p, name: p.name === "Your Name" ? (user.name || p.name) : p.name, email: p.email === "you@company.com" ? (user.email || p.email) : p.email, photo: p.photo || user.picture || null })); }, [user]);
  const [vocab, setVocab] = useState([]);
  const [newWord, setNewWord] = useState("");
  const [slug, setSlug] = useState((user?.email || "user").split("@")[0]);
  const fileRef = useRef(null);
  const onPhoto = (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => { setProfile((p) => ({ ...p, photo: reader.result })); toast("Photo updated"); };
    reader.readAsDataURL(f);
  };
  const setP = (k, val) => setProfile((p) => ({ ...p, [k]: val }));
  const SUBNAV = [tr("navProfileAccount"), "Integrations", tr("navMeetingRecording"), tr("navReportContent"), tr("navReportSharing"), "Notifications", "Ask Octo", tr("navSmartScheduler"), "Folders", tr("navContactsGroups"), tr("navCustomVocabulary"), "Advanced"];
  const ORG_TAB = user && user.org && user.org.role === "admin" ? tr("navCompany") : null;
  const ADMIN_TAB = user && user.internal ? tr("navCompanies") : null;
  const TABS = [...SUBNAV, ...[ORG_TAB, ADMIN_TAB].filter(Boolean)];
  const [sec, setSec] = useState(0);
  const [tg, setTg] = useState({
    autoJoinCal: true, autoJoinUnsched: true, autoNotes: true, transcription: true, playback: true, affective: true,
    internalAccess: true, externalAccess: false, oneClick: true, mtgReports: true, preReads: false, updateCal: false, thumb: true, liveDash: false,
    daily: false, topicReadouts: true, weeklyRecaps: true, recs: true, productUpdates: true, accountInfo: true,
    chatHistory: true, smartLinks: true, availHours: true, minNotice: true, domainDiscovery: true, cxp: false,
  });
  const [whichEvents, setWhichEvents] = useState("all");
  const [whoInvited, setWhoInvited] = useState("any");
  // Report Sharing toggles that persist server-side (Report Distribution + access).
  const PREF_MAP = { mtgReports: "autoRecap", internalAccess: "internalAccess", externalAccess: "externalAccess", oneClick: "oneClick", updateCal: "updateCalendar" };
  const set1 = (k, v) => {
    setTg((p) => ({ ...p, [k]: v }));
    if (PREF_MAP[k]) { fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sharing_prefs: { [PREF_MAP[k]]: v } }) }).then(() => toast("Saved")).catch(() => {}); }
  };
  // Who gets the report after each meeting (one level, "me" by default; api/lib/recap-prefs.js).
  const [shareLevel, setShareLevel] = useState("me");
  const [externalAllowed, setExternalAllowed] = useState(true);
  const saveShareLevel = (level) => {
    const prev = shareLevel;
    setShareLevel(level);
    fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sharing_prefs: { shareLevel: level } }) })
      .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(); setShareLevel(d.sharing_prefs?.shareLevel || level); toast(tr("oaSaved")); })
      .catch(() => { setShareLevel(prev); toast(tr("oaErrGeneric")); });
  };
  // Load persisted sharing preferences on mount.
  useEffect(() => { fetch("/api/settings").then((r) => (r.ok ? r.json() : null)).then((d) => { const p = d && d.sharing_prefs; if (d) { setShareLevel(d.share_level || "me"); setExternalAllowed(d.external_sharing_allowed !== false); } if (p) setTg((t) => ({ ...t, mtgReports: p.autoRecap !== false, internalAccess: p.internalAccess !== false, externalAccess: !!p.externalAccess, oneClick: p.oneClick !== false, updateCal: !!p.updateCalendar })); }).catch(() => {}); }, []);

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
        <button onClick={onBack}><ChevronLeft size={18} className="text-slate-400" /></button>
        <h1 className="text-lg font-bold text-slate-900">{tr("accountSettings")}</h1>
      </div>

      <div className="flex">
        {/* sub-nav */}
        <div className="w-56 shrink-0 border-r border-slate-200 bg-white py-3">
          {TABS.map((s, i) => (
            <button key={s} onClick={() => setSec(i)}
              className={"block w-full px-5 py-2.5 text-left text-[14px] transition " + (sec === i ? "bg-violet-50 font-semibold text-violet-700" : "text-slate-600 hover:bg-slate-50")}>
              {s}
            </button>
          ))}
        </div>

        {/* content */}
        <div className="flex-1 overflow-y-auto px-8 py-7">
          <div className="mx-auto max-w-2xl space-y-5">

            {ORG_TAB && TABS[sec] === ORG_TAB && <OrgBrandingSettings key={user.org.logoVersion + ":" + user.org.botName} org={user.org} onSaved={(org) => onOrgUpdated && onOrgUpdated(org)} />}
            {ADMIN_TAB && TABS[sec] === ADMIN_TAB && <><TesterAccessPanel /><OrgAdminPanel /></>}
            {sec === 0 && (<>
              <SecHead icon={Users} title="Profile & Account" desc="Manage name, role, email, password, and SSO settings." />
              <div className="flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full text-xl font-bold text-white" style={{ background: ownerColor(initialsOf(profile.name)) }}>
                  {profile.photo ? <img src={profile.photo} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" /> : initialsOf(profile.name)}
                </div>
                <input ref={fileRef} type="file" accept="image/*" onChange={onPhoto} className="hidden" />
                <button onClick={() => fileRef.current && fileRef.current.click()} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">{tr("uploadPhoto")}</button>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white">
                <EditableField label="Name" value={profile.name} onSave={(v) => setP("name", v)} />
                <EditableField label="Job title" value={profile.jobTitle} placeholder="Not provided" onSave={(v) => setP("jobTitle", v)} />
                <EditableField label="Role level" value={profile.roleLevel} placeholder="Not provided" onSave={(v) => setP("roleLevel", v)} />
                <EditableField label="Department" value={profile.department} placeholder="Not provided" onSave={(v) => setP("department", v)} />
                <div className="border-t border-slate-100 p-4">
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 p-3 text-[13px] text-amber-800">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0" /> Your primary email cannot be changed because it is connected to an SSO account. To update it, you must first add a password below.
                  </div>
                </div>
                <EditableField label="Primary Email" value={profile.email} onSave={(v) => setP("email", v)} />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <label className="text-sm font-semibold text-slate-800">{tr("defaultLanguage")}</label>
                <p className="mb-2 text-[13px] text-slate-500">Set your default language for the Octomeet dashboard</p>
                <select value={lang} onChange={(e) => setLang(e.target.value)} className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400">
                  {LANGS.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                </select>
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="text-sm font-semibold text-slate-800">Sign-In Methods</div>
                <p className="mb-3 text-[13px] text-slate-500">Connect your accounts to sign in to Octomeet using your credentials from these providers.</p>
                <div className="flex items-center gap-3 rounded-lg border border-slate-200 px-4 py-3"><BrandIcon name="google" size={18} /> <span className="text-sm font-medium text-slate-700">Google</span><Check size={15} className="ml-auto text-emerald-500" /></div>
                <div className="mt-3 flex gap-2">
                  <button onClick={() => toast("Sign-in method - coming soon")} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-500">Add Sign-In Method</button>
                  <button onClick={() => toast("Add password - coming soon")} className="rounded-lg border border-violet-300 px-4 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-50">Add Account Password</button>
                </div>
              </div>
              <DangerZone email={user?.email || profile.email} />
            </>)}

            {sec === 1 && (<>
              <SecHead icon={LayoutGrid} title="Integrations" desc="Manage and connect external tools and services to Octomeet." />
              <div>
                <div className="mb-2 text-sm font-bold text-slate-800">Calendar & Meetings</div>
                <p className="mb-3 text-[13px] text-slate-500">Allow Octomeet to join your meetings and automatically generate meeting summaries</p>
                <div className="rounded-xl border border-slate-200 bg-white">
                  <IntegRow name="Google Calendar" brand="googleCalendar" connectedAs={user?.calendarReady === false ? null : user?.email} onConnect={() => { window.location.href = "/api/auth/google/start"; }} />
                  <IntegRow name="Google Meet" brand="googleMeet" connectedAs={user?.calendarReady === false ? null : user?.email} onConnect={() => { window.location.href = "/api/auth/google/start"; }} />
                  <IntegRow name="Outlook Calendar" brand="outlook" />
                </div>
                <div className="mt-3"><ZoomConnection lang={lang} icon={<BrandIcon name="zoom" />} /></div>
              </div>
              <div>
                <div className="mb-2 text-sm font-bold text-slate-800">Apps</div>
                <div className="rounded-xl border border-slate-200 bg-white">
                  <IntegRow name="Octomeet Web Extension" brand="extension" />
                  <IntegRow name="Slack" brand="slack" />
                  <IntegRow name="HubSpot" brand="hubspot" />
                  <IntegRow name="Salesforce" brand="salesforce" />
                </div>
              </div>
            </>)}

            {sec === 2 && (<>
              <SecHead icon={Video} title="Meeting Recording" desc="Manage how your Octomeet Assistant joins and appears in meetings." />
              <div className="text-sm font-bold text-slate-800">Auto-Join Preferences</div>
              <ToggleRow title="Auto-Join Calendar Events" desc="Auto-joins scheduled meetings from your connected calendar(s)." on={tg.autoJoinCal} onChange={(v) => set1("autoJoinCal", v)}>
                {tg.autoJoinCal && (
                  <div className="mt-3 space-y-3">
                    <div className="inline-flex items-center gap-1.5 rounded bg-emerald-50 px-2 py-0.5 text-[12px] text-emerald-700"><BrandIcon name="googleCalendar" size={13} /> Google Calendar <Check size={12} /></div>
                    <div>
                      <div className="mb-1 text-[13px] font-semibold text-slate-700">Which Calendar Events</div>
                      <Radio label="All calendar events" desc="Octomeet joins every meeting on your calendar" def checked={whichEvents === "all"} onClick={() => setWhichEvents("all")} />
                      <Radio label="Calendar events I'm hosting" desc="Octomeet only joins meetings you created or own" checked={whichEvents === "host"} onClick={() => setWhichEvents("host")} />
                    </div>
                    <div>
                      <div className="mb-1 text-[13px] font-semibold text-slate-700">Who's Invited</div>
                      <Radio label="Any participants" desc="Join regardless of who is on the calendar invite" def checked={whoInvited === "any"} onClick={() => setWhoInvited("any")} />
                      <Radio label="Internal participants only" desc={"Only join when all invitees are from your domain (@" + myDomain + ")"} checked={whoInvited === "internal"} onClick={() => setWhoInvited("internal")} />
                    </div>
                  </div>
                )}
              </ToggleRow>
              <ToggleRow title="Auto-Join Unscheduled Meetings" desc="Octomeet automatically joins unscheduled calls started in Google Meet or Zoom." on={tg.autoJoinUnsched} onChange={(v) => set1("autoJoinUnsched", v)} />
              <div className="text-sm font-bold text-slate-800">Assistant Appearance</div>
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-sm font-semibold text-slate-800">Assistant Name</div>
                <p className="mb-2 text-[13px] text-slate-500">Choose the name your Assistant will show when it joins a meeting.</p>
                <select className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400">
                  <option>OctoMeet</option><option>Meeting Analytics from Octomeet</option><option>{myFirst}'s Assistant</option><option>{myFirst}'s Notetaker</option>
                </select>
              </div>
            </>)}

            {sec === 3 && (<>
              <SecHead icon={Sparkles} title="Report Content" desc="Manage what's captured in your reports and how it's presented." />
              <ToggleRow title="Automatic Meeting Notes" desc="Automatically generate AI-powered summaries, chapters, action items, and key questions, even when transcripts or recordings are disabled." on={tg.autoNotes} onChange={(v) => set1("autoNotes", v)} />
              <ToggleRow title="Transcription" desc="Enable transcription for meeting reports you own." on={tg.transcription} onChange={(v) => set1("transcription", v)} />
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-sm font-semibold text-slate-800">Output Language</div>
                <p className="mb-2 text-[13px] text-slate-500">Octomeet generates transcripts and notes in the meeting's primary language. You can override this.</p>
                <select className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400"><option>Auto-Detected (Default)</option>{LANGS.map((l) => <option key={l.code}>{l.label}</option>)}</select>
              </div>
              <ToggleRow title="Audio & Video Playback" desc="Enable playback for meeting reports you own. Only available with an Enterprise or Enterprise+ plan." on={tg.playback} onChange={(v) => set1("playback", v)} />
              <ToggleRow title="Affective metrics" desc="Include metrics that calculate engagement, sentiment, charisma, and bias in reports." on={tg.affective} onChange={(v) => set1("affective", v)} />
            </>)}

            {sec === 4 && (<>
              <SecHead icon={Share2} title="Report Sharing" desc="Manage how reports are shared with meeting participants." />
              {user?.org && (
                <div className="flex items-start gap-2.5 rounded-xl border border-violet-200 bg-violet-50/60 px-4 py-3 text-[13px] leading-relaxed text-violet-900">
                  <Info size={16} className="mt-0.5 shrink-0 text-violet-600" />
                  <span>{tf("oaAdminsSee", { org: user.org.name })}</span>
                </div>
              )}
              <div className="text-sm font-bold text-slate-800">{tr("shareWho")}</div>
              <ShareLevelPicker value={shareLevel} onChange={saveShareLevel} externalAllowed={externalAllowed} domain={myDomain} />
              <div className="text-sm font-bold text-slate-800">Sharing Preferences</div>
              <ToggleRow title="One-Click Sharing" desc="Share reports instantly with a single click for quicker collaboration." on={tg.oneClick} onChange={(v) => set1("oneClick", v)} />
              <div className="text-sm font-bold text-slate-800">Report Distribution</div>
              <ToggleRow title="Meeting Pre-Reads" desc="Send a recap of the previous meeting before an upcoming meeting" on={tg.preReads} onChange={(v) => set1("preReads", v)} />
              <ToggleRow title="Update Calendar Event" desc="After a meeting, update the calendar event description with a summary and report link" on={tg.updateCal} onChange={(v) => set1("updateCal", v)} />
              <ToggleRow title="Display Meeting Thumbnail" desc="Display thumbnail images in Meeting Recap and Pre-Read emails for reports you own." on={tg.thumb} onChange={(v) => set1("thumb", v)} />
              <div className="text-sm font-bold text-slate-800">Live Meeting Dashboard Access</div>
              <ToggleRow title="Automatically share the Live Meeting Dashboard" desc="Post a link to the live dashboard in the meeting chat." on={tg.liveDash} onChange={(v) => set1("liveDash", v)} />
            </>)}

            {sec === 5 && (<>
              <SecHead icon={Bell} title="Notifications" desc="Manage notifications preferences and email subscriptions." />
              <ToggleRow title="Daily Summaries" desc="Receive daily summaries that highlight the most important updates that may require a response." on={tg.daily} onChange={(v) => set1("daily", v)} />
              <ToggleRow title="Topic Readouts" desc="When Octomeet generates a new Readout from email or messaging, automatically notify me." on={tg.topicReadouts} onChange={(v) => set1("topicReadouts", v)} />
              <ToggleRow title="Weekly Recaps" desc="Receive a Monday summary of last week's meetings and a Thursday wrap-up of remaining action items." on={tg.weeklyRecaps} onChange={(v) => set1("weeklyRecaps", v)} />
              <ToggleRow title="Recommendations" desc="Notify me when Octomeet generates personalized suggestions and action items" on={tg.recs} onChange={(v) => set1("recs", v)} />
              <div className="text-sm font-bold text-slate-800">Your Email Preferences</div>
              <ToggleRow title="Product Updates" desc="Get product updates and announcements from Octomeet" on={tg.productUpdates} onChange={(v) => set1("productUpdates", v)} />
              <ToggleRow title="Account Info" desc="Receive information from Octomeet about your account" on={tg.accountInfo} onChange={(v) => set1("accountInfo", v)} />
            </>)}

            {sec === 6 && (<>
              <SecHead icon={Sparkles} title="Ask Octo" desc="Manage Ask Octo settings and chat history." />
              <ToggleRow title="Chat History" desc="Automatically save your past chats so you can revisit them later. Only visible to you." on={tg.chatHistory} onChange={(v) => set1("chatHistory", v)}>
                <button onClick={() => toast("Chat history deleted")} className="mt-3 rounded-lg border border-rose-300 px-4 py-2 text-sm font-semibold text-rose-600 hover:bg-rose-50">Delete All Chat History</button>
              </ToggleRow>
            </>)}

            {sec === 7 && (<>
              <SecHead icon={Calendar} title="Smart Scheduler" desc="Configure scheduling links, calendar, conference platform, URL, and availability." />
              <ToggleRow title="Smart Scheduler Links" desc="Smart Scheduler links allow others to find a time to meet with you via a scheduling link." on={tg.smartLinks} onChange={(v) => set1("smartLinks", v)} />
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div><div className="text-sm font-semibold text-slate-800">Scheduling Calendar</div><select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none"><option>Google Calendar</option></select></div>
                <div><div className="text-sm font-semibold text-slate-800">Default conferencing platform</div><select className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-500 outline-none"><option>Select one</option><option>Google Meet</option><option>Zoom</option><option>Microsoft Teams</option></select></div>
                <div>
                  <div className="text-sm font-semibold text-slate-800">Custom URL</div>
                  <div className="mt-1 flex items-center gap-2"><span className="text-sm text-slate-500">cal.octomeet.ai/</span><input value={slug} onChange={(e) => setSlug(e.target.value)} className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /><button onClick={async () => { try { await navigator.clipboard.writeText("https://cal.octomeet.ai/" + slug); } catch (e) {} toast("Link copied"); }} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white">Copy</button></div>
                </div>
              </div>
              <ToggleRow title="Available hours" desc="Restrict scheduling to the hours you've designated as available (Mon-Fri, 9:00 AM - 5:00 PM)." on={tg.availHours} onChange={(v) => set1("availHours", v)} />
              <ToggleRow title="Minimum notice" desc="Enforce minimum notice for scheduling meetings (4 hours before event start time)." on={tg.minNotice} onChange={(v) => set1("minNotice", v)} />
            </>)}

            {sec === 8 && (<>
              <SecHead icon={Folder} title="Folders" desc="Control how meeting reports are sorted and displayed in folders." />
              <div><div className="mb-1 text-sm font-bold text-slate-800">Custom Folders</div><p className="mb-3 text-[13px] text-slate-500">Create and manage your own folders to organize meeting reports your way.</p><button onClick={() => toast("New folder - coming soon")} className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"><FolderPlus size={16} /> Add New Folder</button></div>
              <div>
                <div className="mb-1 text-sm font-bold text-slate-800">Smart Folders</div>
                <p className="mb-3 text-[13px] text-slate-500">Auto-organize reports by topic. Show or hide folders that aren't relevant to you.</p>
                <div className="flex flex-wrap gap-2">
                  {["Account Review","Business Review","Coaching Session","Customer Feedback","Customer Success","Educational","Investor Pitch","Job Interview","One-on-One","Partnership Alignment","Planning Meeting","Sales Call","Sales Strategy","Status Update","Training"].map((f) => (
                    <span key={f} className="flex items-center gap-1.5 rounded-md bg-slate-100 px-2.5 py-1.5 text-[12px] text-slate-600"><Folder size={12} className="text-violet-400" /> {f}</span>
                  ))}
                </div>
              </div>
            </>)}

            {sec === 9 && (<>
              <SecHead icon={Users} title="Contacts & Groups" desc="Manage your contact preferences and groups." />
              <ToggleRow title="Domain Discovery" desc="Improve sharing by making yourself discoverable within your domain." on={tg.domainDiscovery} onChange={(v) => set1("domainDiscovery", v)} />
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="text-sm font-semibold text-slate-800">Sync Contacts</div>
                <p className="mb-3 text-[13px] text-slate-500">Sync your contacts from Google or Microsoft to simplify sharing.</p>
                <div className="flex gap-2"><button onClick={() => toast("Connect Google contacts - coming soon")} className="flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"><BrandIcon name="google" size={16} /> Connect Google</button><button onClick={() => toast("Connect Microsoft contacts - coming soon")} className="flex items-center gap-2 rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"><BrandIcon name="microsoft" size={16} /> Connect Microsoft</button></div>
              </div>
              <div className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-400">No contact groups created<br /><span className="text-[13px]">Create a new group for easier sharing</span></div>
            </>)}

            {sec === 10 && (<>
              <SecHead icon={Type} title="Custom Vocabulary" desc="Boost words for better transcript accuracy." />
              <div className="rounded-lg bg-violet-50 p-3 text-[13px] text-violet-700">Maximum 100 entries.</div>
              <div className="text-sm font-semibold text-slate-700">{vocab.length} custom words</div>
              <div className="flex gap-2">
                <input value={newWord} onChange={(e) => setNewWord(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && newWord.trim()) { setVocab((v) => [...v, newWord.trim()]); setNewWord(""); toast("Word added"); } }} placeholder={tr("addWordPlaceholder")} className="flex-1 rounded-lg border border-slate-200 px-3 py-2.5 text-sm outline-none focus:border-violet-400" />
                <button onClick={() => { if (newWord.trim()) { setVocab((v) => [...v, newWord.trim()]); setNewWord(""); toast("Word added"); } }} className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-500"><Plus size={16} /> Add new</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {vocab.map((w, i) => (<span key={i} className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-sm text-slate-700">{w}<button onClick={() => setVocab((v) => v.filter((_, j) => j !== i))} className="text-slate-400 hover:text-rose-500"><X size={13} /></button></span>))}
              </div>
            </>)}

            {sec === 11 && (<>
              <SecHead icon={Settings} title="Advanced" desc="Manage additional controls for your account, security, and preferences." />
              <ToggleRow title="Customer Experience Program" desc="Participate in a voluntary program that stores meeting data to help improve the features in our service." on={tg.cxp} onChange={(v) => set1("cxp", v)} />
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="text-sm font-semibold text-slate-800">Active Sessions</div>
                <p className="mb-3 text-[13px] text-slate-500">See where your account is signed in.</p>
                <div className="flex items-center justify-between rounded-lg border border-slate-200 px-4 py-3"><div><div className="text-sm font-medium text-slate-700">Chrome Browser (Current)</div><div className="text-[12px] text-slate-400">BR · Active just now</div></div><button onClick={() => toast("Session logged out")} className="text-[13px] font-semibold text-violet-600">Log out</button></div>
                <button onClick={() => toast("Logged out of all sessions")} className="mt-3 rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white">Log out of all sessions</button>
              </div>
              <div className="rounded-xl border border-rose-200 bg-white p-4">
                <div className="text-sm font-semibold text-slate-800">Delete Account</div>
                <p className="mb-3 text-[13px] text-slate-500">This action is permanent and cannot be undone.</p>
                <button onClick={() => toast("Account deletion requested")} className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700">Delete my account</button>
              </div>
            </>)}

          </div>
        </div>
      </div>
    </div>
  );
}
function SecHead({ icon: Icon, title, desc }) {
  return (
    <div className="flex items-start gap-3">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-50 text-violet-500"><Icon size={20} /></div>
      <div><h2 className="text-lg font-bold text-slate-900">{title}</h2><p className="text-[13px] text-slate-500">{desc}</p></div>
    </div>
  );
}
function Field({ label, value, muted, edit }) {
  return (
    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5 last:border-0">
      <div><span className="text-sm font-medium text-slate-700">{label}</span></div>
      <div className="flex items-center gap-3"><span className={"text-sm " + (muted ? "italic text-slate-400" : "text-slate-700")}>{value}</span>{edit && <button className="text-slate-300 hover:text-violet-500">✎</button>}</div>
    </div>
  );
}
// Who records (api/lib/capture-mode.js): notetaker (default), hybrid, browser only. Used by a person without a
// company (Settings) and by company admins (Administración > Políticas, with the minutes to wait for the click).
function CaptureModeCard({ mode, waitMin, onChange, onWait, lockedBy, disabled }) {
  const name = { hybrid: tr("captureHybrid"), extension: tr("captureExtension"), bot: tr("captureBot") };
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="mb-2 text-[13px] leading-relaxed text-slate-500">{tr("captureDesc")}</p>
      {lockedBy
        ? <p className="rounded-lg bg-slate-50 px-3 py-2 text-[13px] text-slate-600">{tf("captureByCompany", { mode: name[mode] || name.bot })}</p>
        : (
          <div className={disabled ? "pointer-events-none opacity-60" : ""}>
            <Radio label={name.bot} desc={tr("captureBotDesc")} checked={mode === "bot"} onClick={() => mode !== "bot" && onChange("bot")} />
            <Radio label={name.hybrid} desc={tf("captureHybridDesc", { n: waitMin || 2 })} checked={mode === "hybrid"} onClick={() => mode !== "hybrid" && onChange("hybrid")} />
            <Radio label={name.extension} desc={tr("captureExtensionDesc")} checked={mode === "extension"} onClick={() => mode !== "extension" && onChange("extension")} />
            {onWait && mode === "hybrid" && (
              <label className="mt-2 flex items-center justify-between gap-4 text-[13px] text-slate-700">{tr("captureWait")}
                <select value={waitMin || 2} onChange={(e) => onWait(Number(e.target.value))} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm outline-none focus:border-violet-400">
                  {[1, 2, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
              </label>
            )}
          </div>
        )}
    </div>
  );
}

function Radio({ label, desc, def, checked, onClick }) {
  return (
    <button onClick={onClick} className="flex w-full items-start gap-2.5 py-1.5 text-left">
      <span className={"mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border-2 " + (checked ? "border-violet-600" : "border-slate-300")}>{checked && <span className="h-2 w-2 rounded-full bg-violet-600" />}</span>
      <span><span className="text-[13px] font-medium text-slate-700">{label}</span>{def && <span className="ml-1.5 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">Default</span>}<span className="block text-[12px] text-slate-400">{desc}</span></span>
    </button>
  );
}

/* ========================= MEETING DETAIL ========================== */
// Build a REAL per-metric time series for the sparkline, derived from the actual meeting:
//  - engagement: speaking activity over time (turns + word density + questions per time bucket)
//  - sentiment:  the real sentiment timeline from the AI analysis
//  - readScore:  a blend of the engagement + sentiment curves
// Each metric gets a DISTINCT, data-grounded shape (no more identical fake curves).
function metricSeries(kind, meeting) {
  const N = 10;
  const turns = (meeting.transcript || []).filter((t) => t && t.at != null && t.at >= 0);
  let durSec = (meeting.durationMin || 0) * 60;
  if (!durSec && turns.length) durSec = Math.max(...turns.map((t) => t.at)) || 0;
  const sentRaw = (Array.isArray(meeting.sentimentTimeline) && meeting.sentimentTimeline.length) ? meeting.sentimentTimeline : null;
  const sc = meeting.scores || {};
  const resample = (a, n) => { if (!a || !a.length) return new Array(n).fill(0.5); if (a.length === 1) return new Array(n).fill(a[0]); const out = []; for (let i = 0; i < n; i++) { const idx = (i / (n - 1)) * (a.length - 1); const lo = Math.floor(idx), hi = Math.ceil(idx), f = idx - lo; out.push(a[lo] * (1 - f) + a[hi] * f); } return out; };
  const norm = (arr) => { const mn = Math.min(...arr), mx = Math.max(...arr); const r = (mx - mn) || 1; return arr.map((x) => (x - mn) / r); };

  // Real engagement signal: per-bucket talking activity.
  let engShape = null;
  if (durSec > 0 && turns.length) {
    const act = new Array(N).fill(0);
    for (const t of turns) { const b = Math.min(N - 1, Math.max(0, Math.floor((t.at / durSec) * N))); const words = (t.text || "").split(/\s+/).filter(Boolean).length; act[b] += 1 + words / 35 + ((t.text || "").includes("?") ? 2 : 0); }
    if (act.some((x) => x > 0)) engShape = norm(act);
  }
  const sentShape = sentRaw ? resample(sentRaw.map((x) => (x + 1) / 2), N) : null; // [-1..1] -> [0..1]

  let shape;
  if (kind === "sentiment") shape = sentShape || engShape || new Array(N).fill(0.5);
  else if (kind === "engagement") shape = engShape || sentShape || new Array(N).fill(0.5);
  else { const e = engShape || sentShape || new Array(N).fill(0.5); const s = sentShape || e; shape = e.map((x, i) => 0.6 * x + 0.4 * s[i]); }

  const v = Number.isFinite(sc[kind === "readScore" ? "overall" : kind]) ? sc[kind === "readScore" ? "overall" : kind] : 60;
  const mean = shape.reduce((a, b) => a + b, 0) / shape.length;
  return shape.map((x) => Math.max(2, Math.min(100, v + (x - mean) * 22))); // center on the value, real swing
}

// Lightweight inline sparkline (line + soft gradient fill) that stretches to its container.
function Sparkline({ data, color = "#7C3AED", className = "h-9 w-full" }) {
  const vals = (Array.isArray(data) && data.length > 1) ? data : [50, 52, 51, 53, 52, 54, 53, 55];
  const n = vals.length, W = 100, H = 30, pad = 3;
  const min = Math.min(...vals), max = Math.max(...vals), range = (max - min) || 1;
  const pts = vals.map((v, i) => [(i / (n - 1)) * W, H - pad - ((v - min) / range) * (H - pad * 2)]);
  const line = pts.map((p, i) => (i === 0 ? "M" : "L") + p[0].toFixed(1) + " " + p[1].toFixed(1)).join(" ");
  const area = `${line} L ${W} ${H} L 0 ${H} Z`;
  const gid = "spk_" + color.replace(/[^a-z0-9]/gi, "");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className} aria-hidden>
      <defs><linearGradient id={gid} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={color} stopOpacity="0.18" /><stop offset="100%" stopColor={color} stopOpacity="0" /></linearGradient></defs>
      <path d={area} fill={`url(#${gid})`} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function fmtClock(s) {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(ss).padStart(2, "0");
}
const MARKER_STYLE = {
  // Soft pastel palette (per the reference); each type's color is reused for its report section.
  // Yellow + violet aren't in the reference palette, so they're generated in the same pastel key.
  chapter: { color: "#8E7BD6", get label() { return tr("chaptersTopics"); } }, // violet
  question: { color: "#5FC4A0", get label() { return tr("keyQuestions"); } }, // green
  action: { color: "#6E9BD6", get label() { return tr("actionItems"); } }, // blue
  highlight: { color: "#E3BE55", get label() { return tr("highlightsTab"); } }, // yellow (generated)
};

// Custom video player with a marker timeline (chapters / questions / action items /
// highlights as colored dots) AND smart playback modes on hover, like Read.ai:
//  - Recording: the full video.
//  - Highlights: the SAME video (dots visible) but plays only the highlight scenes.
//  - Trailer: a clean 5-6 scene teaser of the most important moments, with fade
//    transitions and a single continuous progress line (no dots) - looks like one video.
// Scenes snap to transcript turn boundaries so messages are never cut mid-sentence.
// Split a transcript turn into short, readable, sentence-style phrases (Netflix-style captions):
// break on sentence enders, wrap long sentences to <=84 chars, capitalize each phrase.
function splitPhrases(text) {
  const t = String(text || "").replace(/[—–]/g, "-").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const sentences = t.match(/[^.!?…]+[.!?…]+|\S[^.!?…]*$/g) || [t];
  const out = [];
  for (let s of sentences) {
    s = s.trim(); if (!s) continue;
    if (s.length <= 84) { out.push(s); continue; }
    let cur = "";
    for (const w of s.split(" ")) { if ((cur + " " + w).trim().length > 84) { if (cur) out.push(cur.trim()); cur = w; } else cur = (cur + " " + w).trim(); }
    if (cur) out.push(cur.trim());
  }
  return out.map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

export function MeetingVideo({ videoRef, src, coverAt, markers, turns, subtitles, meetingId, shareTok, coverDone, coverUrl, durationMin, dubs = {}, nameMap = {}, speakerTimeline = [], audioOnly = false }) {
  const [dur, setDur] = useState(0);
  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [everPlayed, setEverPlayed] = useState(false); // until the user hits play, show 0:00 (poster sits at the cover frame)
  const [hover, setHover] = useState(null);
  const markerTooltipId = useId();
  const [hovering, setHovering] = useState(false);
  const [mode, setMode] = useState(null);
  const [fading, setFading] = useState(false);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState(1);
  const [collapsed, setCollapsed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMetrics, setShowMetrics] = useState(true);
  const [showHighlights, setShowHighlights] = useState(true);
  const [showNames, setShowNames] = useState(false); // Read.ai-style active-speaker name label - OFF by default: Meet already paints each person's name onto their tile in the composited video, so our overlay is redundant (toggle kept in Settings for anyone who wants the lower-third)
  const [autoplayClick, setAutoplayClick] = useState(true);
  const [volume, setVolume] = useState(1);
  const [volOpen, setVolOpen] = useState(false);
  const [subLang, setSubLang] = useState("off"); // subtitles language - OFF by default
  const [subMenu, setSubMenu] = useState(false);
  const [dubMenu, setDubMenu] = useState(false);
  const [dubUrl, setDubUrl] = useState(null);       // media proxy URL when a dubbed version is active
  const [dubLang, setDubLang] = useState(null);
  const [dubStatus, setDubStatus] = useState("idle"); // idle | dubbing | ready | error
  const dubPollRef = useRef(null);
  // Languages already dubbed (from the persisted meeting.dubs) - switchable instantly, no re-dub.
  const [availDubs, setAvailDubs] = useState(() => Object.keys(dubs || {}).filter((k) => dubs[k] && dubs[k].status === "dubbed"));
  const [dubAcct, setDubAcct] = useState(null); // ElevenLabs plan + remaining credits (for the menu)
  const dubMediaUrl = (lang) => `/api/dub?meetingId=${encodeURIComponent(meetingId)}&lang=${encodeURIComponent(lang)}${shareTok ? `&share=${encodeURIComponent(shareTok)}` : ""}`;
  const [subCache, setSubCache] = useState(() => (subtitles && typeof subtitles === "object") ? subtitles : {}); // { lang: [translated text per turn] }, pre-loaded from the report
  const [subBusy, setSubBusy] = useState(false);
  const cc = subLang !== "off";
  const barRef = useRef(null), wrapRef = useRef(null), volRef = useRef(null), volDragRef = useRef(false), startedRef = useRef(false);
  const scrubRef = useRef(null); // hidden <video> used to render the seek-bar hover thumbnail (YouTube-style)
  const [scrub, setScrub] = useState(null); // { frac, t } while the cursor is over the seek bar
  const segsRef = useRef([]), segIdxRef = useRef(0), modeRef = useRef(null), transRef = useRef(false);

  // Capture a real video frame (owner only, once) and store it as the report cover, so
  // share/recap emails show the actual recording still. Uses the same-origin /frame proxy so
  // the canvas isn't CORS-tainted; if it still taints, we silently keep the branded fallback.
  useEffect(() => {
    if (shareTok || coverDone) return;
    const bid = ((src || "").match(/botId=([^&]+)/) || [])[1];
    if (!bid) return;
    let done = false;
    const hv = document.createElement("video");
    hv.crossOrigin = "anonymous"; hv.muted = true; hv.preload = "auto"; hv.playsInline = true;
    hv.src = "/api/recall/frame?botId=" + bid;
    const cleanup = () => { try { hv.removeAttribute("src"); hv.load(); } catch (e) {} };
    hv.addEventListener("loadedmetadata", () => { try { hv.currentTime = Math.min(Math.max(1, coverAt || 1), (hv.duration || 2) - 0.1); } catch (e) {} });
    hv.addEventListener("seeked", () => {
      if (done) return; done = true;
      try {
        const c = document.createElement("canvas");
        const vw = hv.videoWidth || 640, vh = hv.videoHeight || 360;
        c.width = 640; c.height = Math.round((640 * vh) / vw);
        c.getContext("2d").drawImage(hv, 0, 0, c.width, c.height);
        const data = c.toDataURL("image/jpeg", 0.72); // throws if tainted -> caught below
        fetch("/api/recall/cover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ botId: bid, image: data }) }).catch(() => {});
      } catch (e) { /* tainted/decode fail: branded cover stays */ }
      cleanup();
    });
    hv.addEventListener("error", cleanup);
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src, shareTok, coverDone]);

  const uniqAts = [...new Set((markers || []).map((m) => m.at).filter((a) => a != null && a >= 0).map((s) => Math.round(s)))].sort((a, b) => a - b);
  const tns = (turns || []).filter((t) => t && t.at != null).sort((a, b) => a.at - b.at);

  // Snap an anchor to natural boundaries: start at the turn it falls in, end at a later
  // turn boundary so the spoken message finishes (never cut mid-sentence). Min ~6s.
  const snapScene = (anchor, cap) => {
    const minLen = 6;
    if (!tns.length) { const st = Math.max(0, anchor); return { start: st, end: cap ? Math.min(cap, st + 9) : st + 9 }; }
    let i = 0; for (let k = 0; k < tns.length; k++) { if (tns[k].at <= anchor) i = k; else break; }
    const start = tns[i].at;
    let j = i, end = tns[j + 1] ? tns[j + 1].at : (cap || start + minLen);
    while (end - start < minLen && j + 1 < tns.length) { j++; end = tns[j + 1] ? tns[j + 1].at : (cap || start + minLen); }
    if (cap) end = Math.min(end, cap);
    if (end <= start) end = cap ? Math.min(cap, start + minLen) : start + minLen;
    return { start, end };
  };
  const mergeScenes = (scs) => { scs.sort((a, b) => a.start - b.start); const out = []; for (const s of scs) { const last = out[out.length - 1]; if (last && s.start <= last.end + 0.5) last.end = Math.max(last.end, s.end); else out.push({ ...s }); } return out; };

  const buildSegments = (kind, total) => {
    const cap = total && isFinite(total) && total > 0 ? total : 0;
    const hiAts = [...new Set((markers || []).filter((m) => m.type === "highlight" && m.at != null).map((m) => Math.round(m.at)))].filter((s) => !cap || s < cap - 0.5).sort((a, b) => a - b);
    if (kind === "highlights") {
      const ats = hiAts.length ? hiAts : uniqAts.filter((s) => !cap || s < cap - 0.5);
      if (!ats.length) return [];
      return mergeScenes(ats.map((a) => snapScene(a, cap)));
    }
    // trailer: 5-6 high-engagement scenes (prefer highlights), spread across the meeting.
    let srcA = hiAts.length >= 3 ? hiAts : uniqAts.filter((s) => !cap || s < cap - 0.5);
    if (srcA.length < 3 && cap) { const want = 6; const extra = Array.from({ length: want }, (_, i) => Math.round((cap * (i + 0.6)) / (want + 0.2))); srcA = [...new Set([...srcA, ...extra])].filter((s) => s < cap - 0.5).sort((a, b) => a - b); }
    const anchors = srcA.length <= 6 ? srcA : Array.from({ length: 6 }, (_, i) => srcA[Math.floor((i * srcA.length) / 6)]);
    return mergeScenes(anchors.map((a) => snapScene(a, cap))).slice(0, 6);
  };
  const segTotal = (segs) => segs.reduce((a, s) => a + (s.end - s.start), 0);
  const mins = (s) => (!s || s < 60 ? "<1m" : Math.round(s / 60) + "m");

  const startMode = (kind) => {
    const v = videoRef.current; if (!v) return;
    const total = isFinite(v.duration) && v.duration > 0 ? v.duration : (dur || 0);
    const segs = kind === "full" ? [] : buildSegments(kind, total);
    if (kind !== "full" && !segs.length) kind = "full";
    segsRef.current = segs; segIdxRef.current = 0; modeRef.current = kind; transRef.current = false; setFading(false); setMode(kind);
    try { v.currentTime = segs.length ? segs[0].start : 0; } catch (e) {}
    const p = v.play(); if (p && p.catch) p.catch(() => {});
  };
  const clearMode = () => { modeRef.current = null; segsRef.current = []; transRef.current = false; setFading(false); setMode(null); };
  const resumePlay = () => { const v = videoRef.current; if (!v) return; clearMode(); startedRef.current = true; v.play().catch(() => {}); };

  // Advance to the next scene. Trailer fades out/in; Highlights jumps instantly.
  const advance = (v) => {
    transRef.current = true;
    const fade = modeRef.current === "trailer";
    const doSeek = () => {
      const segs = segsRef.current, next = segIdxRef.current + 1;
      if (next >= segs.length) { v.pause(); clearMode(); return; }
      segIdxRef.current = next; try { v.currentTime = segs[next].start; } catch (e) {}
      const p = v.play(); if (p && p.catch) p.catch(() => {});
      if (fade) setTimeout(() => { setFading(false); transRef.current = false; }, 160);
      else transRef.current = false;
    };
    if (fade) { setFading(true); setTimeout(doSeek, 300); } else doSeek();
  };

  const onTime = (e) => {
    const v = e.currentTarget; setCur(v.currentTime);
    if ((modeRef.current === "highlights" || modeRef.current === "trailer") && segsRef.current.length && !transRef.current) {
      const seg = segsRef.current[segIdxRef.current];
      if (seg && v.currentTime >= seg.end - 0.08) advance(v);
    }
  };

  const toggle = () => { const v = videoRef.current; if (!v) return; if (v.paused) { if (!startedRef.current && (!mode || mode === "full")) { v.currentTime = 0; } startedRef.current = true; v.play().catch(() => {}); } else v.pause(); };
  const onBar = (e) => { const b = barRef.current, v = videoRef.current; if (!b || !v || !dur) return; const r = b.getBoundingClientRect(); clearMode(); v.currentTime = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * dur; };
  // Seek-bar hover preview (YouTube-style): as the cursor moves over the bar, seek a hidden <video> to that
  // moment and show it in a small thumbnail that follows the cursor. Guarded so we never pile up seeks.
  const onBarHover = (e) => {
    // Movement on a marker bubbles here too: show its text, never a video preview.
    if (e.target.closest("[data-timeline-marker]")) { setScrub(null); return; }
    const b = barRef.current; if (!b || !dur) return;
    setHover(null);
    const r = b.getBoundingClientRect();
    const frac = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    const t = frac * dur;
    setScrub({ frac, t });
    const pv = scrubRef.current;
    if (pv && Number.isFinite(t) && !pv.seeking && Math.abs((pv.currentTime || 0) - t) > 0.15) { try { pv.currentTime = t; } catch (err) {} }
  };
  const onBarLeave = () => setScrub(null);
  const showMarker = (mk) => { setScrub(null); setHover(mk); };
  const fs = () => { const w = wrapRef.current; if (!w) return; try { document.fullscreenElement ? document.exitFullscreen() : w.requestFullscreen(); } catch (e) {} };
  const setD = (e) => { const d = e.currentTarget.duration; if (isFinite(d)) setDur(d); };
  const toggleMute = () => { const v = videoRef.current; if (!v) return; v.muted = !v.muted; setMuted(v.muted); };
  const cycleRate = () => { const v = videoRef.current; if (!v) return; const next = rate === 1 ? 1.5 : rate === 1.5 ? 2 : 1; v.playbackRate = next; setRate(next); };
  const RATES = [0.5, 0.75, 1, 1.5, 2]; // symmetric around 1x so "Normal" sits in the exact middle dot
  const setRateTo = (r) => { const v = videoRef.current; if (v) v.playbackRate = r; setRate(r); };
  const applyVol = (val) => { const x = Math.min(1, Math.max(0, val)); setVolume(x); const v = videoRef.current; if (v) { v.volume = x; v.muted = x === 0; } setMuted(x === 0); };
  const volFromEvent = (e) => { const t = volRef.current; if (!t) return; const r = t.getBoundingClientRect(); applyVol(1 - (e.clientY - r.top) / r.height); };
  const startVolDrag = (e) => { e.preventDefault(); volDragRef.current = true; volFromEvent(e); const mv = (ev) => volFromEvent(ev); const up = () => { volDragRef.current = false; window.removeEventListener("mousemove", mv); window.removeEventListener("mouseup", up); }; window.addEventListener("mousemove", mv); window.addEventListener("mouseup", up); };
  const SUB_LANGS = ["English", "Español (Latinoamérica)", "Português (Brasil)", "Français", "Deutsch", "Italiano", "한국어", "日本語"];
  // ElevenLabs video dubbing (keeps each participant's voice). Estimated cost by duration.
  const DUB_LANGS = [["es", "Español"], ["en", "English"], ["pt", "Português"], ["fr", "Français"], ["de", "Deutsch"], ["it", "Italiano"], ["ja", "日本語"], ["ko", "한국어"], ["zh", "中文"], ["hi", "हिन्दी"], ["ru", "Русский"], ["ar", "العربية"]];
  const DUB_USD_PER_MIN = 0.33;
  const dubCost = "$" + (Math.max((dur || (meetingId ? 60 : 0)) / 60, 1) * DUB_USD_PER_MIN).toFixed(2);
  const switchToDub = (lang) => { setDubLang(lang); setDubUrl(dubMediaUrl(lang)); setDubStatus("ready"); startedRef.current = false; setEverPlayed(false); };
  const startDub = async (lang) => {
    setDubMenu(false);
    if (dubPollRef.current) { clearInterval(dubPollRef.current); dubPollRef.current = null; }
    if (lang === "original") { setDubUrl(null); setDubLang(null); setDubStatus("idle"); return; }
    // Already dubbed -> switch instantly (no re-dub: it feels seamless and never re-spends credits).
    if (availDubs.includes(lang)) { switchToDub(lang); return; }
    setDubLang(lang); setDubStatus("dubbing"); setDubUrl(null);
    try {
      const r = await fetch("/api/dub", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "start", meetingId, lang }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) {
        setDubStatus("error");
        toast(d.error === "upgrade_required" ? "AI dubbing is a paid feature - upgrade your plan to dub meetings"
          : d.error === "no_elevenlabs_key" ? "Dubbing is not configured yet"
          : d.error === "no_recording" ? "This meeting has no recording to dub (older recordings expire after 7 days)"
          : ("Dubbing could not start: " + (d.detail || d.error || "unknown error")));
        return;
      }
      if (d.ready) { setAvailDubs((a) => a.includes(lang) ? a : [...a, lang]); switchToDub(lang); return; } // was already dubbed server-side
      dubPollRef.current = setInterval(async () => {
        try {
          const sr = await fetch("/api/dub", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "status", meetingId, lang }) });
          const sd = await sr.json().catch(() => ({}));
          if (sd.ready) { clearInterval(dubPollRef.current); dubPollRef.current = null; setAvailDubs((a) => a.includes(lang) ? a : [...a, lang]); switchToDub(lang); toast(tr("dubbedVideoReady")); }
          else if (sd.status === "failed") { clearInterval(dubPollRef.current); dubPollRef.current = null; setDubStatus("error"); toast("Dubbing failed - the recording may be too long, or you may be out of ElevenLabs credits"); }
        } catch (e) {}
      }, 6000);
    } catch (e) { setDubStatus("error"); toast("Network error"); }
  };
  useEffect(() => () => { if (dubPollRef.current) clearInterval(dubPollRef.current); }, []);
  // Check the ElevenLabs plan/credits the first time the dubbing menu opens, so the user can see
  // up front whether a dub can run (out of credits is the usual reason it "does nothing").
  useEffect(() => {
    if (!dubMenu || dubAcct || !meetingId || shareTok) return;
    fetch("/api/dub", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "account", meetingId, lang: "en" }) })
      .then((r) => r.json()).then((d) => setDubAcct(d || { ok: false })).catch(() => {});
  }, [dubMenu, dubAcct, meetingId, shareTok]);
  // Translate (once) via the server, which caches into reports.subtitles so it is instant next time.
  const fetchLang = async (k) => {
    const texts = (turns || []).map((t) => t.text || "");
    if (!texts.length || !meetingId) return null;
    try {
      const r = await fetch("/api/pretranslate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId, lang: k, texts, shareToken: shareTok || undefined }) });
      const d = await r.json();
      if (r.ok && Array.isArray(d.lines)) { setSubCache((c) => ({ ...c, [k]: d.lines })); return d.lines; }
    } catch (e) {}
    return null;
  };
  const chooseLang = async (k) => {
    setSubLang(k); setSubMenu(false);
    if (k === "off" || subCache[k]) return;
    setSubBusy(true);
    await fetchLang(k);
    setSubBusy(false);
  };
  // On-demand translation: we DON'T pre-translate all languages (that cost ~8x). Subtitles are
  // translated only when a language is selected (chooseLang), then cached in the report so the
  // next time is instant + free. Any languages already cached load immediately.
  // The active subtitle phrase (and a stable key) for a language at a given time: split the turn
  // into phrases and advance through them across the turn's duration (Netflix-style).
  const phraseAt = (lang, time) => {
    const tns = turns || [];
    let idx = -1;
    for (let i = 0; i < tns.length; i++) { const tn = tns[i]; if (tn && tn.at != null && tn.at <= time + 0.3) idx = i; else if (tn && tn.at != null) break; }
    if (idx < 0) return { text: "" };
    const raw = (subCache[lang] && subCache[lang][idx]) || (tns[idx] && tns[idx].text) || "";
    const phrases = splitPhrases(raw);
    if (!phrases.length) return { text: "" };
    const at = tns[idx].at || 0;
    const nextAt = (tns[idx + 1] && tns[idx + 1].at != null) ? tns[idx + 1].at : at + Math.max(2.5, phrases.length * 2.5);
    const span = Math.max(0.6, nextAt - at);
    const pi = Math.min(phrases.length - 1, Math.floor(Math.min(0.999, Math.max(0, (time - at) / span)) * phrases.length));
    return { text: phrases[pi] };
  };

  const pip = async () => { const v = videoRef.current; if (!v) return; try { document.pictureInPictureElement ? await document.exitPictureInPicture() : await v.requestPictureInPicture(); } catch (e) {} };

  // Chapter-segmented progress track + current chapter name (Read.ai-style).
  const chapAts = dur ? [...new Set((markers || []).filter((m) => m.type === "chapter" && m.at != null && m.at < dur).map((m) => Math.round(m.at)))].sort((a, b) => a - b) : [];
  const bounds = [0, ...chapAts, dur];
  const segs2 = []; for (let i = 0; i < bounds.length - 1; i++) if (bounds[i + 1] > bounds[i]) segs2.push({ start: bounds[i], end: bounds[i + 1] });
  let curChapter = ""; if (everPlayed) { const cm = (markers || []).filter((m) => m.type === "chapter" && m.at != null).sort((a, b) => a.at - b.at); for (const c of cm) { if (c.at <= cur) curChapter = c.label; else break; } }
  // Active-speaker name label at the current time. PRIMARY source = the worker's speakerTimeline: the
  // EXACT person whose tile is on screen at each moment (from the video, not the diarization guess), so
  // the name is always the right person - no A/B swap - and it is "" during a SCREEN SHARE (no person ->
  // the label hides). Older recordings without a timeline fall back to the diarization turns (+ nameMap
  // for the fuller name). Both sources are time-ordered.
  const usingTimeline = Array.isArray(speakerTimeline) && speakerTimeline.length > 0;
  let curSpeaker = "";
  if (everPlayed && usingTimeline) {
    for (let i = 0; i < speakerTimeline.length; i++) {
      const e = speakerTimeline[i];
      if (!e || e.t == null) continue;
      // EXACT transition timing: the name flips the instant playback reaches the switch time the worker
      // recorded (no look-ahead), so the label always matches whoever the video just cut to - never the
      // previous person during the cross-fade. "" = screen share -> overlay hides.
      if (e.t <= cur) curSpeaker = e.name || "";
      else break;
    }
  } else if (everPlayed && turns && turns.length) {
    for (let i = 0; i < turns.length; i++) {
      const tn = turns[i];
      if (!tn || tn.at == null) continue;
      if (tn.at <= cur + 0.25) { if (tn.speaker && !isPlaceholderName(tn.speaker)) curSpeaker = tn.speaker; }
      else break;
    }
  }
  // Current subtitle line (the latest transcript turn whose timestamp has passed), in the
  // chosen language (translated cache when available, else the original text).
  // Netflix-style subtitle: the active phrase for the chosen language (same logic the dub uses).
  const capText = cc ? phraseAt(subLang, cur).text : "";

  // "started" = the user actually pressed play (NOT just the poster frame seeked to coverAt).
  // So a freshly opened report shows "Recording" and plays from 0; only after real playback
  // does it offer "Play (Xm left)" to resume.
  const started = startedRef.current && dur > 0 && cur > 2;
  // effDur = the video's own duration once loaded, else the KNOWN meeting length (durationMin). Old
  // recordings (no faststart) report duration only after buffering, so without this the "Recording"
  // label and the timeline total sit at 0:00 / blank until the whole file downloads.
  const effDur = dur > 0 ? dur : (durationMin ? durationMin * 60 : 0);
  const MENU = [
    started
      ? { k: "full", label: tr("play"), sub: tf("reportTimeLeft", { time: mins(Math.max(0, effDur - cur)) }), primary: true, resume: true }
      : { k: "full", label: tr("recording"), sub: effDur ? mins(effDur) : "", primary: true },
    { k: "trailer", label: tr("trailer"), sub: dur ? mins(segTotal(buildSegments("trailer", dur))) : "<1m" },
    { k: "highlights", label: tr("highlights"), sub: uniqAts.length ? mins(segTotal(buildSegments("highlights", dur))) : "-" },
  ];

  // Trailer plays as ONE continuous clip: hide the dots and show montage progress/time.
  const isTrailer = mode === "trailer";
  // Until the user actually starts playback, the timeline reads 0:00 with an empty bar even
  // though the poster frame sits at the cover moment - so opening a report always shows 0:00.
  const shownCur = everPlayed ? cur : 0;
  let barPct, tLeft, tRight;
  if (isTrailer && segsRef.current.length) {
    const segs = segsRef.current, i = Math.min(segIdxRef.current, segs.length - 1);
    const tot = segTotal(segs) || 1;
    const done = segs.slice(0, i).reduce((a, s) => a + (s.end - s.start), 0);
    const within = Math.min(Math.max(cur - segs[i].start, 0), segs[i].end - segs[i].start);
    barPct = ((done + within) / tot) * 100; tLeft = fmtClock(done + within); tRight = fmtClock(tot);
  } else { barPct = effDur ? (shownCur / effDur) * 100 : 0; tLeft = fmtClock(shownCur); tRight = fmtClock(effDur); }

  return (
    <div ref={wrapRef} onMouseEnter={() => setHovering(true)} onMouseLeave={() => setHovering(false)} className="group relative overflow-hidden rounded-2xl border border-slate-200 bg-black shadow-sm">
      {/* Instant-open (bug 4): when a real cover image exists, show it as the poster (no decode wait)
          AND load the plain byte-0 URL (no "#t=" fragment) so preload="auto" buffers from the START -
          play-from-0 is then already warm, with no mid-file-then-0 double range fetch. Legacy rows
          without a cover keep the "#t=" seek so they still show a mid-video still. */}
      <video ref={videoRef} src={dubUrl || (coverUrl ? src : (src + "#t=" + (coverAt || 8)))} poster={!dubUrl && coverUrl ? coverUrl : undefined} preload="auto" playsInline
        onClick={() => { if (autoplayClick && !collapsed) toggle(); }}
        onLoadedMetadata={setD} onDurationChange={setD} onTimeUpdate={onTime}
        onSeeking={(e) => setCur(e.currentTarget.currentTime)} onSeeked={(e) => setCur(e.currentTarget.currentTime)}
        onPlay={() => { setPlaying(true); setEverPlayed(true); startedRef.current = true; }} onPause={() => setPlaying(false)} className={"aspect-video w-full bg-black" + (collapsed ? " hidden" : "")} />
      {/* Fade-to-black overlay for seamless trailer scene transitions. */}
      {!collapsed && <div className="pointer-events-none absolute inset-0 z-20 bg-black transition-opacity duration-300" style={{ opacity: fading ? 1 : 0 }} />}
      {/* Collapse the video to just its control bar (toggle is in the bar when collapsed). */}
      {!collapsed && (
        <button onClick={() => setCollapsed(true)} title={tr("collapseVideo")}
          className="absolute right-3 top-3 z-40 flex h-9 w-9 items-center justify-center rounded-lg bg-white/90 text-violet-700 shadow transition hover:bg-white">
          <ChevronsDownUp size={18} />
        </button>
      )}
      {/* Dubbing in progress indicator */}
      {!collapsed && dubStatus === "dubbing" && (
        <div className="absolute left-3 top-3 z-40 flex items-center gap-2 rounded-lg bg-black/75 px-3 py-1.5 text-[12px] font-medium text-white"><Loader2 size={13} className="animate-spin" /> {tr("translatingAudio")} {dubLang}…</div>
      )}
      {/* Audio translation (ElevenLabs dubbing - keeps each participant's real voice). Top-right, owner only. */}
      {!collapsed && !shareTok && meetingId && (
        <div className="absolute right-14 top-3 z-40">
          <button onClick={() => setDubMenu((s) => !s)} title={tr("audioTranslation")}
            className={"group/dubbtn relative flex h-9 w-9 items-center justify-center rounded-lg bg-white/90 shadow transition hover:bg-white " + (dubUrl ? "text-violet-700" : "text-slate-700")}>
            <Languages size={18} />
            {dubStatus === "dubbing" && <Loader2 size={12} className="absolute -right-1 -top-1 animate-spin text-violet-600" />}
            {dubUrl && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-violet-500 ring-2 ring-white" />}
            <span className="pointer-events-none absolute right-0 top-11 z-50 whitespace-nowrap rounded-md bg-black/85 px-2 py-1 text-[11px] font-medium text-white opacity-0 transition group-hover/dubbtn:opacity-100">{tr("audioTranslation")}</span>
          </button>
          {dubMenu && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setDubMenu(false)} />
              <div className="absolute right-0 top-11 z-50 max-h-[20rem] w-64 overflow-y-auto rounded-2xl border border-white/10 bg-neutral-950/95 p-2 text-white shadow-2xl">
                <div className="flex items-center justify-center gap-1.5 px-3 pt-2 text-center text-[13px] font-bold"><Languages size={14} /> {tr("audioTranslation")}</div>
                <div className="px-3 pb-1 text-center text-[11px] text-white/50">{tr("dubKeepsVoices")} · ~{dubCost}</div>
                {dubAcct && (dubAcct.ok
                  ? <div className={"px-3 pb-2 text-center text-[10.5px] " + (dubAcct.canDub ? "text-white/35" : "text-rose-300")}>{dubAcct.canDub ? `ElevenLabs: ${(dubAcct.remaining || 0).toLocaleString()} credits left` : "Out of ElevenLabs credits - top up to dub"}</div>
                  : <div className="px-3 pb-2 text-center text-[10.5px] text-rose-300">ElevenLabs: {String(dubAcct.detail || "unavailable").slice(0, 60)}</div>)}
                <button onClick={() => startDub("original")} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-white/10"><span className="w-4">{!dubUrl && <Check size={15} className="text-violet-300" />}</span>{tr("original")}</button>
                {DUB_LANGS.map(([code, label]) => {
                  const active = dubLang === code && dubUrl;
                  const ready = availDubs.includes(code);
                  const busy = dubLang === code && dubStatus === "dubbing";
                  return (
                    <button key={code} onClick={() => startDub(code)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-white/10">
                      <span className="w-4">{active && <Check size={15} className="text-violet-300" />}</span>
                      <span className={active ? "font-semibold" : "text-white/85"}>{label}</span>
                      <span className="ml-auto flex items-center gap-1.5">
                        {busy && <Loader2 size={13} className="animate-spin text-white/60" />}
                        {ready && !active && !busy && <span className="rounded-full bg-violet-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">Ready</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
      {/* Active-speaker name label (Read.ai-style lower-third), bottom-left, above the control bar.
          Full name (name + last name) when resolvable, and a per-person color dot (matches their avatar). */}
      {!collapsed && showNames && curSpeaker && everPlayed && (() => {
        const speakerFull = usingTimeline ? curSpeaker : (nameMap[curSpeaker] || curSpeaker);
        return (
          <div className="pointer-events-none absolute bottom-16 left-4 z-30 flex items-center gap-2 rounded-lg bg-black/65 px-3 py-1.5 shadow-lg backdrop-blur-sm" style={{ transform: "translateZ(0)" }}>
            <span className="h-2 w-2 rounded-full" style={{ background: avatarColor(speakerFull) }} />
            <span className="text-[14px] font-semibold leading-none text-white" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.9)" }}>{speakerFull}</span>
          </div>
        );
      })()}
      {/* Subtitles overlay (off by default; language chosen via the CC menu). */}
      {!collapsed && cc && (capText || subBusy) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 z-30 flex justify-center px-6" style={{ transform: "translateZ(0)" }}>
          <span className="line-clamp-2 max-w-[70%] rounded-lg bg-black/80 px-3 py-1.5 text-center text-[15px] font-medium leading-snug text-white shadow-lg" style={{ textShadow: "0 1px 3px rgba(0,0,0,0.95)" }}>{subBusy && !subCache[subLang] ? tr("translatingSubtitles") : capText}</span>
        </div>
      )}
      {/* Hover menu: smart playback modes (only when paused so it doesn't block viewing). */}
      {!collapsed && !playing && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-black/30">
          {MENU.map((mi) => (
            <button key={mi.k} onClick={(e) => { e.stopPropagation(); mi.resume ? resumePlay() : startMode(mi.k); }}
              className={"flex w-60 items-center justify-center gap-2 rounded-xl px-5 py-3 text-[15px] font-semibold backdrop-blur-sm transition " + (mi.primary ? "bg-violet-600 text-white shadow-lg hover:bg-violet-500" : "bg-white/15 text-white hover:bg-white/25")}>
              {mi.label} <span className="font-normal text-white/75">{mi.sub}</span>
            </button>
          ))}
        </div>
      )}
      <div className={collapsed ? "relative z-30 bg-neutral-900 px-4 pb-3 pt-3" : "absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/80 to-transparent px-4 pb-3 pt-10"}>
        {/* Settings popover (metrics / highlights / autoplay + playback speed). */}
        {showSettings && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setShowSettings(false)} />
            <div className="absolute bottom-12 right-2 z-50 w-72 rounded-2xl border border-white/10 bg-neutral-900/95 p-2 text-white shadow-2xl backdrop-blur-md">
              <div className="px-2 py-2 text-center text-[14px] font-bold tracking-wide">{tr("settings")}</div>
              {[
                { label: tr("showSpeakerNames"), v: showNames, set: setShowNames },
                { label: tr("showMetricsOverlay"), v: showMetrics, set: setShowMetrics },
                { label: tr("showHighlightsOverlay"), v: showHighlights, set: setShowHighlights },
                { label: tr("autoplayClick"), v: autoplayClick, set: setAutoplayClick },
              ].map((row) => (
                <div key={row.label} className="flex items-center justify-between px-3 py-2">
                  <span className="text-[13px] text-white/90">{row.label}</span>
                  <button onClick={() => row.set((x) => !x)} className={"relative h-5 w-9 shrink-0 rounded-full transition " + (row.v ? "bg-violet-500" : "bg-white/25")}>
                    <span className={"absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all " + (row.v ? "left-[18px]" : "left-0.5")} />
                  </button>
                </div>
              ))}
              <div className="mt-1 px-3 text-[13px] text-white/90">{tr("playbackSpeed2")}</div>
              <div className="relative mx-4 mb-1 mt-3 flex items-center justify-between">
                <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/20" />
                {RATES.map((r) => (
                  <button key={r} onClick={() => setRateTo(r)} title={r + "x"}
                    className={"relative h-3 w-3 rounded-full transition " + (rate === r ? "bg-violet-400 ring-4 ring-violet-400/30" : "bg-white/40 hover:bg-white/70")} />
                ))}
              </div>
              {/* 5 evenly-spaced dots -> 1x is the middle dot at 2/4 = 50% of the track. */}
              <div className="relative mx-4 mb-1 h-4 text-[10px] text-white/40">
                <span className="absolute left-0">.5x</span>
                <span className="absolute -translate-x-1/2" style={{ left: "50%" }}>{tr("speedNormal")}</span>
                <span className="absolute right-0">2x</span>
              </div>
            </div>
          </>
        )}
        {showHighlights && hover && dur > 0 && !isTrailer && (
          // z-50 so it sits above the controls/menus; clamp the center to >=130px (half the max
          // width) from each edge so a near-left/right marker's tooltip is never clipped by the
          // player's overflow-hidden wrapper.
          <div id={markerTooltipId} role="tooltip" className="pointer-events-none absolute bottom-12 z-50 max-w-[260px] -translate-x-1/2 rounded-lg bg-slate-900/95 px-2.5 py-1.5 text-[11px] leading-snug text-white shadow-lg" style={{ left: `clamp(130px, ${(hover.at / dur) * 100}%, calc(100% - 130px))` }}>
            <span className="font-semibold" style={{ color: MARKER_STYLE[hover.type].color }}>{MARKER_STYLE[hover.type].label}</span>
            <span className="text-white/85"> · {hover.label}</span>
          </div>
        )}
        {/* Seek-bar hover preview: a mini video of the exact moment under the cursor. Always mounted (kept
            warm) but invisible until hovering; positioned to follow the cursor, clamped away from the edges. */}
        {!collapsed && src && dur > 0 && !audioOnly && (
          <div aria-hidden={!scrub || !!hover} className={"pointer-events-none absolute bottom-12 z-50 -translate-x-1/2 overflow-hidden rounded-lg border border-white/20 bg-black shadow-2xl transition-opacity duration-100 " + (scrub && !hover ? "opacity-100" : "opacity-0")}
            style={{ visibility: scrub && !hover ? "visible" : "hidden", left: `clamp(90px, ${(scrub ? scrub.frac : 0) * 100}%, calc(100% - 90px))` }}>
            <video ref={scrubRef} src={src} muted playsInline preload="metadata" className="block h-[96px] w-[168px] bg-black object-cover" />
            <div className="absolute inset-x-0 bottom-0 bg-black/75 py-0.5 text-center font-mono text-[10px] font-medium text-white">{fmtClock(scrub ? scrub.t : 0)}</div>
          </div>
        )}
        {isTrailer ? (
          /* Trailer: one continuous clean line, no dots. */
          <div ref={barRef} onClick={onBar} onMouseMove={onBarHover} onMouseLeave={onBarLeave} className="relative h-3 cursor-pointer">
            <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-white/30" />
            <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-violet-500" style={{ width: barPct + "%" }} />
          </div>
        ) : (
          /* Recording / Highlights: chapter-segmented track with colored dots ABOVE it. */
          <div ref={barRef} onClick={onBar} onMouseMove={onBarHover} onMouseLeave={onBarLeave} className="relative h-4 cursor-pointer">
            {showHighlights && dur > 0 && markers.map((mk, i) => (
              <button key={i} type="button" data-timeline-marker onMouseEnter={() => showMarker(mk)} onMouseLeave={() => setHover(null)}
                onFocus={() => showMarker(mk)} onBlur={() => setHover((current) => current === mk ? null : current)}
                onKeyDown={(e) => { if (e.key === "Escape") setHover(null); }}
                onClick={(e) => { e.stopPropagation(); clearMode(); const v = videoRef.current; if (v) { v.currentTime = mk.at; v.play().catch(() => {}); } }}
                className="absolute top-0 h-2 w-2 -translate-x-1/2 rounded-full border border-white/70 transition hover:scale-150"
                style={{ left: `${(mk.at / dur) * 100}%`, background: MARKER_STYLE[mk.type].color }} aria-label={mk.label} aria-describedby={hover === mk ? markerTooltipId : undefined} />
            ))}
            {(dur > 0 ? (segs2.length ? segs2 : [{ start: 0, end: dur }]) : []).map((sg, i) => {
              const f = Math.min(1, Math.max(0, (shownCur - sg.start) / Math.max(0.5, sg.end - sg.start)));
              return (
                <div key={i} className="absolute bottom-0.5 h-1 overflow-hidden rounded-full bg-white/30" style={{ left: `calc(${(sg.start / dur) * 100}% + 1.5px)`, width: `calc(${((sg.end - sg.start) / dur) * 100}% - 3px)` }}>
                  <div className="h-full rounded-full bg-violet-500" style={{ width: f * 100 + "%" }} />
                </div>
              );
            })}
          </div>
        )}
        <div className="mt-1.5 flex items-center gap-3 text-white">
          <button onClick={toggle} className="hover:text-violet-300">{playing ? <Pause size={18} fill="white" /> : <Play size={18} fill="white" />}</button>
          <span className="whitespace-nowrap font-mono text-[12px] text-white/90">{tLeft} / {tRight}</span>
          {showMetrics && !isTrailer && curChapter && <span className="truncate text-[12px] text-white/70">• {curChapter}</span>}
          {mode && mode !== "full" && <span className="shrink-0 rounded bg-violet-500/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide">{mode === "trailer" ? tr("trailer") : tr("highlights")}</span>}
          <div className="flex-1" />
          {/* Volume (Prime Video style): hover the speaker -> vertical slider appears; it stays
              while the cursor is over the button OR the slider (they overlap a few px so there is
              NO gap) and while dragging; it disappears as soon as you move away. No clicking. */}
          <div className="relative" onMouseEnter={() => setVolOpen(true)} onMouseLeave={() => { if (!volDragRef.current) setVolOpen(false); }}>
            {volOpen && (
              <div className="absolute bottom-full left-1/2 z-50 -translate-x-1/2 pb-2">{/* pb-2 = transparent hover bridge so the card sits above the icon without breaking hover */}
                <div className="flex flex-col items-center rounded-full border border-white/10 bg-neutral-900/95 px-3 py-3.5 shadow-xl">
                  <div ref={volRef} onMouseDown={startVolDrag} className="relative h-20 w-2 cursor-pointer rounded-full bg-white/20">
                    <div className="absolute bottom-0 left-0 w-full rounded-full bg-violet-500" style={{ height: (muted ? 0 : volume) * 100 + "%" }} />
                    <div className="absolute left-1/2 h-3.5 w-3.5 -translate-x-1/2 translate-y-1/2 rounded-full bg-white shadow-md ring-1 ring-black/10" style={{ bottom: (muted ? 0 : volume) * 100 + "%" }} />
                  </div>
                </div>
              </div>
            )}
            <button onClick={toggleMute} title={tr("muteVolume")} className="hover:text-violet-300">{muted || volume === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
          </div>
          {/* Subtitles: own button + language menu (off by default). */}
          <div className="relative">
            {subMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setSubMenu(false)} />
                <div className="absolute bottom-9 right-0 z-50 max-h-[19rem] w-64 overflow-y-auto rounded-2xl border border-white/10 bg-neutral-950/95 p-2 text-white shadow-2xl backdrop-blur-md">
                  <div className="flex items-center justify-center gap-2 px-3 py-2 text-[14px] font-bold">{tr("subtitles")} {subBusy && <Loader2 size={13} className="animate-spin text-white/60" />}</div>
                  {["off", ...SUB_LANGS].map((k) => (
                    <button key={k} onClick={() => chooseLang(k)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-[14px] hover:bg-white/10">
                      <span className="w-4">{subLang === k && <Check size={15} className="text-violet-300" />}</span>
                      <span className={subLang === k ? "font-semibold" : "text-white/85"}>{k === "off" ? tr("off") : k}</span>
                    </button>
                  ))}
                </div>
              </>
            )}
            <button onClick={() => setSubMenu((s) => !s)} title={tr("subtitlesTitle")}
              className={"flex h-5 items-center rounded px-1 text-[11px] font-bold transition hover:text-violet-300 " + (cc ? "bg-white text-neutral-900" : "")}>CC</button>
          </div>
          <button onClick={() => setShowSettings((s) => !s)} title={tr("settingsTitle")} className="flex items-center gap-0.5 hover:text-violet-300"><Settings size={16} />{rate !== 1 && <span className="text-[10px] font-semibold">{rate}x</span>}</button>
          <button onClick={pip} title={tr("pipTitle")} className="hover:text-violet-300"><PictureInPicture2 size={16} /></button>
          <button onClick={fs} title={tr("fullscreen")} className="hover:text-violet-300"><Maximize2 size={16} /></button>
          {collapsed && <button onClick={() => setCollapsed(false)} title={tr("expandVideo")} className="hover:text-violet-300"><ChevronsUpDown size={16} /></button>}
        </div>
      </div>
    </div>
  );
}

// Clickable timestamp pill - jumps the meeting video to that moment.
function TimeChip({ t, onClick, className = "" }) {
  if (!t) return null;
  return (
    <button onClick={onClick} title={tr("jumpToMoment")}
      className={"inline-flex shrink-0 items-center gap-1 rounded bg-violet-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-violet-600 transition hover:bg-violet-100 " + className}>
      <Play size={9} fill="currentColor" />{t}
    </button>
  );
}

// Side chat - answers questions about THIS meeting from its transcript + report.
function AskPanel({ meeting, shared, shareTok, savedDeck }) {
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  // Presentation composer
  const [showComposer, setShowComposer] = useState(false);
  // A deck already exists for this meeting -> the button opens it by default (cached), with a small
  // "+" to compose a new one. Kept in sync with the parent's existence check + our own generation.
  const [hasDeck, setHasDeck] = useState(!!savedDeck);
  useEffect(() => { setHasDeck(!!savedDeck); }, [savedDeck]);
  const [slideCount, setSlideCount] = useState(8);
  const [themeId, setThemeId] = useState("sleek-dark");
  const [customC1, setCustomC1] = useState("#0E1116"); // background/base color
  const [customC2, setCustomC2] = useState("#7C3AED"); // accent color
  const [withImages, setWithImages] = useState(false); // generate AI images based on the meeting
  const [atts, setAtts] = useState([]); // [{kind:'image'|'file', name, mediaType, data, text}]
  const [genBusy, setGenBusy] = useState(false);
  const [deckState, setDeckState] = useState(null); // {deck, theme, imgUrls, meta}
  const canPresent = !!(meeting.summary || (meeting.actionItems && meeting.actionItems.length) || (meeting.transcript && meeting.transcript.length));
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, busy]);

  const onFiles = async (fileList) => {
    const out = [];
    for (const f of Array.from(fileList || []).slice(0, 6)) {
      if (f.type.startsWith("image/")) { try { out.push(await downscaleImage(f)); } catch (e) {} }
      else if (/\.(txt|md|csv)$/i.test(f.name) || f.type.startsWith("text/")) out.push({ kind: "file", name: f.name, text: await f.text() });
      else toast("Unsupported file: " + f.name);
    }
    setAtts((a) => [...a, ...out].slice(0, 6));
  };
  const generate = async (regenerate) => {
    if (genBusy) return;
    setGenBusy(true); setShowComposer(false);
    const images = atts.filter((a) => a.kind === "image").map((a) => ({ mediaType: a.mediaType, data: a.data }));
    const files = atts.filter((a) => a.kind === "file").map((a) => ({ name: a.name, text: a.text }));
    try {
      const r = await fetch("/api/slides", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, shareToken: shared ? shareTok : undefined, slideCount, themeId, withImages, images, files, regenerate: !!regenerate }) });
      const d = await r.json();
      if (r.status === 429) { toast(withImages ? "You've hit your plan's limit for presentations with images - upgrade for more." : "You've hit your plan's limit for presentations - upgrade in Plans for more."); return; }
      if (!r.ok || !d.deck) { toast("Couldn't generate the deck - try again"); return; }
      const genImages = Array.isArray(d.genImages) ? d.genImages : [];
      const imgUrls = images.map((im) => `data:${im.mediaType};base64,${im.data}`).concat(genImages);
      const deck = coerceDeck(d.deck, { wantN: slideCount, imageCount: imgUrls.length });
      const theme = themeId === "custom" ? customTheme(customC1, customC2) : getTheme(d.themeId || themeId);
      setDeckState({ deck, theme, imgUrls, meta: d.meta });
      setHasDeck(true); // a saved deck now exists -> button defaults to opening it
      setAtts([]);
    } catch (e) { toast("Network error"); } finally { setGenBusy(false); }
  };

  const suggested = (meeting.keyQA || []).map((q) => q.q).filter(Boolean).slice(0, 4);
  const sug = suggested.length ? suggested : [tr("sugSummarizeDecisions"), tr("sugActionItemsOwners"), tr("sugNextSteps"), tr("sugOpenQuestions")];

  const buildContext = () => {
    const tr = (meeting.transcript || []).map((t) => `${t.speaker}: ${t.text}`).join("\n").slice(0, 70000);
    const ai = (meeting.actionItems || []).map((a) => `- ${a.task} (${a.owner})`).join("\n");
    return `Meeting: ${meeting.title}\nSummary: ${meeting.summary || ""}\nAction items:\n${ai}\n\nTranscript:\n${tr || "(no transcript)"}`;
  };

  const ask = async (textArg) => {
    const question = (textArg ?? input).trim();
    if (!question || busy) return;
    const history = [...msgs, { role: "user", text: question }];
    setInput(""); setMsgs(history); setBusy(true);
    try {
      const sys = "You are Octo, answering questions about ONE meeting. Use ONLY the meeting data below. Be concise and specific; mention who said what when useful. Reply in the SAME language as the question. If the answer isn't in the meeting, say you couldn't find it in this meeting. Never use em dashes or en dashes (the — or – characters), only a normal hyphen (-).\n\n=== MEETING ===\n" + buildContext();
      const apiMsgs = history.filter((m) => m.role === "user" || m.role === "assistant").slice(-8).map((m) => ({ role: m.role, content: m.text }));
      const ans = await callClaude(apiMsgs, sys);
      setMsgs((m) => [...m, { role: "assistant", text: ans || "-" }]);
    } catch (e) {
      setMsgs((m) => [...m, { role: "assistant", text: "I couldn't analyze the meeting right now - make sure the report finished, then try again." }]);
    } finally { setBusy(false); }
  };

  return (
    <aside className="hidden w-[340px] shrink-0 flex-col border-l border-slate-200 bg-white lg:flex">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3"><Sparkles size={16} className="text-violet-500" /><span className="text-sm font-bold text-slate-900">{tr("askOcto")}</span></div>
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        {msgs.length === 0 && <p className="text-[13px] leading-relaxed text-slate-400">{tr("askOctoEmptyState")}</p>}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user"
            ? "ml-auto max-w-[88%] rounded-2xl bg-violet-600 px-3 py-2 text-sm text-white"
            : "mr-auto max-w-[92%] whitespace-pre-wrap rounded-2xl bg-slate-100 px-3 py-2 text-sm leading-relaxed text-slate-700"}>{m.text}</div>
        ))}
        {busy && <div className="mr-auto flex items-center gap-2 text-sm text-slate-400"><Loader2 size={14} className="animate-spin" />{tr("octoThinking")}</div>}
        <div ref={endRef} />
      </div>
      {msgs.length === 0 && (
        <div className="space-y-2 px-4 pb-1">
          {sug.map((q, i) => (
            <button key={i} onClick={() => ask(q)} className="flex w-full items-start gap-2 rounded-xl border border-slate-200 px-3 py-2 text-left text-[13px] text-slate-600 transition hover:border-violet-300 hover:bg-violet-50/50"><Sparkles size={13} className="mt-0.5 shrink-0 text-violet-400" />{q}</button>
          ))}
        </div>
      )}
      <div className="relative border-t border-slate-200 p-3">
        {showComposer && (
          <>
            <div className="fixed inset-0 z-10" onClick={() => setShowComposer(false)} />
            <div className="absolute bottom-16 left-3 right-3 z-20 rounded-2xl border border-slate-200 bg-white p-3 shadow-2xl">
              <div className="mb-2 flex items-center gap-1.5 text-[13px] font-bold text-slate-800"><Presentation size={14} className="text-violet-600" /> {tr("presentation2")}</div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{tr("slides2")}</div>
              <div className="mb-3 flex gap-1.5">
                {[5, 8, 10, 12].map((n) => (
                  <button key={n} onClick={() => setSlideCount(n)} className={"flex-1 rounded-lg border py-1.5 text-[13px] font-semibold " + (slideCount === n ? "border-violet-500 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600")}>{n}</button>
                ))}
              </div>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{tr("theme")}</div>
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                {THEME_LIST.map((t) => (
                  <button key={t.id} onClick={() => setThemeId(t.id)} className={"flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left " + (themeId === t.id ? "border-violet-500" : "border-slate-200")}>
                    <span className="flex h-5 w-5 overflow-hidden rounded-full ring-1 ring-black/10"><span className="h-full w-1/2" style={{ background: t.bg }} /><span className="h-full w-1/2" style={{ background: t.accent }} /></span>
                    <span className="text-[12px] font-medium text-slate-700">{t.name}</span>
                  </button>
                ))}
                <button onClick={() => setThemeId("custom")} className={"flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left " + (themeId === "custom" ? "border-violet-500" : "border-slate-200")}>
                  <span className="flex h-5 w-5 overflow-hidden rounded-full ring-1 ring-black/10"><span className="h-full w-1/2" style={{ background: customC1 }} /><span className="h-full w-1/2" style={{ background: customC2 }} /></span>
                  <span className="text-[12px] font-medium text-slate-700">{tr("customColor")}</span>
                </button>
              </div>
              {themeId === "custom" && (
                <div className="mb-3 flex items-center gap-3 rounded-lg border border-violet-200 bg-violet-50/50 px-2.5 py-2">
                  <span className="text-[11px] font-semibold text-slate-500">{tr("pickColors")}</span>
                  <label className="relative ml-auto h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-full ring-1 ring-black/10" title={tr("bgColor")} style={{ background: customC1 }}>
                    <input type="color" value={customC1} onChange={(e) => setCustomC1(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                  </label>
                  <label className="relative h-7 w-7 shrink-0 cursor-pointer overflow-hidden rounded-full ring-1 ring-black/10" title={tr("accentColor")} style={{ background: customC2 }}>
                    <input type="color" value={customC2} onChange={(e) => setCustomC2(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
                  </label>
                </div>
              )}
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{tr("images2")}</div>
              <div className="mb-3 flex gap-1.5">
                <button onClick={() => setWithImages(false)} className={"flex-1 rounded-lg border py-1.5 text-[12px] font-semibold " + (!withImages ? "border-violet-500 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600")}>{tr("noImages2")}</button>
                <button onClick={() => setWithImages(true)} className={"flex-1 rounded-lg border py-1.5 text-[12px] font-semibold " + (withImages ? "border-violet-500 bg-violet-50 text-violet-700" : "border-slate-200 text-slate-600")}>{tr("aiImages2")}</button>
              </div>
              {withImages && <div className="mb-3 -mt-1 text-[11px] leading-snug text-slate-400">{tr("aiImagesHint")}</div>}
              {atts.length > 0 && (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {atts.map((a, i) => (<span key={i} className="flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[11px] text-slate-600">{a.kind === "image" ? <ImagePlus size={11} /> : <Paperclip size={11} />}{(a.name || "image").slice(0, 18)}<button onClick={() => setAtts((x) => x.filter((_, j) => j !== i))}><X size={11} /></button></span>))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] font-medium text-slate-600 hover:bg-slate-50">
                  <Paperclip size={13} /> {tr("attach")}
                  <input type="file" multiple accept="image/*,.txt,.md,.csv,text/*" className="hidden" onChange={(e) => onFiles(e.target.files)} />
                </label>
                <button onClick={() => generate(false)} disabled={genBusy} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-70">{genBusy ? <><Loader2 size={13} className="animate-spin" /> {tr("generating")}</> : <><Sparkles size={13} /> {tr("generate")}</>}</button>
              </div>
            </div>
          </>
        )}
        <div className="flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 focus-within:border-violet-400">
          {hasDeck ? (
            <div className="flex shrink-0 items-center overflow-hidden rounded-lg bg-violet-100 text-violet-700">
              <button onClick={() => generate(false)} disabled={genBusy} title={tr("openSlides")} className="flex h-8 items-center gap-1 pl-2 pr-1.5 transition hover:bg-violet-200 disabled:opacity-50">{genBusy ? <Loader2 size={16} className="animate-spin" /> : <Presentation size={16} />}</button>
              <button onClick={() => canPresent ? setShowComposer((v) => !v) : toast(tr("availableWhenReportReady"))} disabled={genBusy} title={tr("newSlides")} className="flex h-8 w-6 items-center justify-center border-l border-violet-200 transition hover:bg-violet-200 disabled:opacity-50"><Plus size={13} /></button>
            </div>
          ) : (
            <button onClick={() => canPresent ? setShowComposer((v) => !v) : toast(tr("availableWhenReportReady"))} disabled={genBusy} title={tr("generatePresentationTitle")} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-100 text-violet-700 transition hover:bg-violet-200 disabled:opacity-50">{genBusy ? <Loader2 size={18} className="animate-spin" /> : <Presentation size={18} />}</button>
          )}
          <input value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") ask(); }} placeholder={tr("askOctoPlaceholder")} className="flex-1 bg-transparent text-sm outline-none" />
          <button onClick={() => ask()} disabled={busy} className="text-violet-600 transition disabled:text-slate-300"><Send size={16} /></button>
        </div>
      </div>
      {deckState && <SlidesModal deck={deckState.deck} theme={deckState.theme} imgUrls={deckState.imgUrls} meta={deckState.meta} onClose={() => setDeckState(null)} onRegenerate={() => generate(true)} regenerating={genBusy} />}
    </aside>
  );
}

// Per-person access role chooser (Viewer / Editor / Remove Access) - matches Read.ai.
// Menu is FIXED-positioned so the share modal's scroll/overflow never clips it.
function RoleDropdown({ role, onChange, onRemove }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const openMenu = () => {
    const r = btnRef.current && btnRef.current.getBoundingClientRect();
    if (r) { const W = 288, below = window.innerHeight - r.bottom; setPos({ left: Math.max(8, Math.min(r.right - W, window.innerWidth - W - 8)), top: below > 250 ? r.bottom + 6 : null, bottom: below > 250 ? null : window.innerHeight - r.top + 6 }); }
    setOpen(true);
  };
  return (
    <div className="relative" onClick={(e) => e.stopPropagation()}>
      <button ref={btnRef} onClick={() => (open ? setOpen(false) : openMenu())} className={"flex items-center gap-1 rounded-lg border px-3 py-1.5 text-[13px] font-medium text-slate-700 transition hover:bg-slate-50 " + (open ? "border-violet-400" : "border-slate-200")}>{role} {open ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>
      {open && pos && (
        <>
          <div className="fixed inset-0 z-[70]" onClick={() => setOpen(false)} />
          <div className="fixed z-[71] w-72 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl" style={{ left: pos.left, top: pos.top != null ? pos.top : undefined, bottom: pos.bottom != null ? pos.bottom : undefined }}>
            {[{ k: "Viewer", icon: <Eye size={16} />, d: tr("roleViewerDesc") }, { k: "Editor", icon: <Pencil size={16} />, d: tr("roleEditorDesc") }].map((o) => (
              <button key={o.k} onClick={() => { onChange(o.k); setOpen(false); }} className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left hover:bg-slate-50">
                <span className="mt-0.5 text-slate-500">{o.icon}</span>
                <span className="flex-1">
                  <span className="flex items-center justify-between text-[14px] font-semibold text-slate-800">{o.k}{role === o.k && <Check size={15} className="text-violet-600" />}</span>
                  <span className="mt-0.5 block text-[12px] leading-snug text-slate-500">{o.d}</span>
                </span>
              </button>
            ))}
            <div className="my-1 border-t border-slate-100" />
            <button onClick={() => { onRemove(); setOpen(false); }} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[14px] font-medium text-rose-600 hover:bg-rose-50"><MinusCircle size={16} /> {tr("removeAccess")}</button>
          </div>
        </>
      )}
    </div>
  );
}

// ===== AI Smart Document (Gamma-style rich doc) =====
const escD = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const DOC_CSS = `*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#1e1b2e;line-height:1.65;max-width:760px;margin:0 auto;padding:40px 36px;background:#fff}
.title{font-size:30px;font-weight:800;color:#5b21b6;margin:0 0 2px;line-height:1.2}
.subtitle{color:#64748b;font-size:14.5px;margin-top:2px}
.tags{margin:14px 0 4px}
.tag{display:inline-block;background:#ede9fe;color:#6d28d9;font-size:12px;font-weight:700;border-radius:999px;padding:3px 11px;margin:0 5px 5px 0}
.tldr{background:#f5f3ff;border-left:4px solid #7c3aed;border-radius:10px;padding:14px 16px;margin:20px 0;font-size:15px}
.tldr b{color:#6d28d9;text-transform:uppercase;font-size:11px;letter-spacing:.06em}
h2{font-size:19px;color:#4c1d95;margin:28px 0 8px;font-weight:800}
p{margin:8px 0}ul{margin:8px 0;padding-left:22px}li{margin:5px 0}
.ai li b{color:#1e1b2e}
.quote{font-style:italic;color:#475569;border-left:3px solid #c4b5fd;padding:4px 0 4px 16px;margin:22px 0;font-size:15.5px}
.foot{margin-top:36px;color:#a78bfa;font-size:12px;font-weight:600;border-top:1px solid #eee;padding-top:14px}
@media print{body{padding:0}}`;
function docHTML(doc, meta) {
  doc = doc || {}; meta = meta || {};
  const tags = (doc.tags || []).map((t) => `<span class="tag">${escD(t)}</span>`).join("");
  const sections = (doc.sections || []).map((s) =>
    `<h2>${escD(s.emoji || "")} ${escD(s.heading || "")}</h2>`
    + (s.paragraphs || []).map((p) => `<p>${escD(p)}</p>`).join("")
    + ((s.bullets && s.bullets.length) ? `<ul>${s.bullets.map((b) => `<li>${escD(b)}</li>`).join("")}</ul>` : "")
  ).join("");
  const decisions = (doc.decisions && doc.decisions.length) ? `<h2>✅ Decisions</h2><ul>${doc.decisions.map((d) => `<li>${escD(d)}</li>`).join("")}</ul>` : "";
  const aitems = (doc.actionItems && doc.actionItems.length) ? `<h2>📋 Action Items</h2><ul class="ai">${doc.actionItems.map((a) => `<li><b>${escD(a.task)}</b>${a.owner ? ` - ${escD(a.owner)}` : ""}${a.due ? ` <span style="color:#7c3aed;font-weight:600">(${escD(a.due)})</span>` : ""}</li>`).join("")}</ul>` : "";
  const next = (doc.nextSteps && doc.nextSteps.length) ? `<h2>➡️ Next Steps</h2><ul>${doc.nextSteps.map((n) => `<li>${escD(n)}</li>`).join("")}</ul>` : "";
  const quote = (doc.quote && doc.quote.text) ? `<div class="quote">“${escD(doc.quote.text)}”${doc.quote.who ? `<br><span style="font-style:normal;font-weight:700;color:#7c3aed">- ${escD(doc.quote.who)}</span>` : ""}</div>` : "";
  let dateStr = ""; try { if (meta.date) dateStr = new Date(meta.date).toLocaleDateString([], { year: "numeric", month: "long", day: "numeric" }); } catch (e) {}
  const body = `<div class="title">${escD(doc.title || meta.title || "Meeting")}</div>`
    + ((doc.meetingTypeLabel || meta.meetingTypeLabel) ? `<div style="display:inline-block;margin:8px 0 2px;padding:3px 11px;border-radius:999px;background:#ede9fe;color:#6d28d9;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase">${escD(doc.meetingTypeLabel || meta.meetingTypeLabel)}</div>` : "")
    + (doc.subtitle ? `<div class="subtitle">${escD(doc.subtitle)}</div>` : "")
    + (dateStr ? `<div class="subtitle">${escD(dateStr)}</div>` : "")
    + (tags ? `<div class="tags">${tags}</div>` : "")
    + (doc.tldr ? `<div class="tldr"><b>${escD(doc.summaryLabel || "Resumen")}</b><br>${escD(doc.tldr)}</div>` : "")
    + sections + decisions + aitems + next + quote
    + `<div class="foot">Generated by OctoMeet AI 🐙</div>`;
  const title = escD(doc.title || meta.title || "Meeting Document");
  const full = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>${DOC_CSS}</style></head><body>${body}</body></html>`;
  return { full, title: doc.title || meta.title || "Meeting" };
}
function DocModal({ loading, doc, meta, onClose, onRegenerate, regenerating, canDownload = true }) {
  const built = loading ? null : docHTML(doc, meta);
  const full = built ? built.full : "";
  const title = built ? built.title : "Meeting";
  const base = (title || "meeting").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "_").slice(0, 60) || "meeting";
  const dlPDF = () => { const w = window.open("", "_blank"); if (w) { w.document.write(full); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 350); } toast("Opening printable doc - choose 'Save as PDF'"); };
  const dlWord = () => { const url = URL.createObjectURL(new Blob([full], { type: "application/msword" })); const a = document.createElement("a"); a.href = url; a.download = base + ".doc"; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1500); toast("Word document downloaded"); };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-3 sm:p-6" onClick={onClose}>
      <div className="flex h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><Sparkles size={16} className="text-violet-600" /> {tr("aiDocument")}</div>
          <div className="flex items-center gap-2">
            {onRegenerate && <button onClick={onRegenerate} disabled={loading || regenerating} title={tr("generateFreshVersion")} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">{regenerating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} {tr("regenerate")}</button>}
            {canDownload && <>
            <button onClick={dlPDF} disabled={loading} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-50"><Download size={14} /> PDF</button>
            <button onClick={dlWord} disabled={loading} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"><Download size={14} /> Word</button>
            </>}
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
          </div>
        </div>
        {loading ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-slate-500">
            <Loader2 size={30} className="animate-spin text-violet-600" />
            <div className="text-sm font-medium">{tr("generatingDocument")}</div>
            <div className="text-[12px] text-slate-400">{tr("analyzingMeeting")}</div>
          </div>
        ) : (
          <iframe title="document" srcDoc={full} className="w-full flex-1 bg-white" />
        )}
      </div>
    </div>
  );
}

// Downscale + re-encode an image to JPEG before sending (keeps the request small/fast).
async function downscaleImage(file, max = 1280, quality = 0.82) {
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
  cv.getContext("2d").drawImage(bmp, 0, 0, cv.width, cv.height);
  const dataUrl = cv.toDataURL("image/jpeg", quality);
  return { kind: "image", name: file.name, mediaType: "image/jpeg", data: dataUrl.split(",")[1] };
}

// Full-screen Gamma-style deck preview (thumbnail rail + slide viewer) + PDF / PPTX export.
function SlidesModal({ deck, theme, imgUrls, meta, onClose, onRegenerate, regenerating }) {
  const [idx, setIdx] = useState(0);
  const full = useMemo(() => deckHTML(deck, theme, imgUrls), [deck, theme, imgUrls]);
  const one = useMemo(() => deckHTML({ ...deck, slides: [deck.slides[idx]] }, theme, imgUrls, { fit: true }), [deck, theme, imgUrls, idx]);
  useEffect(() => {
    const k = (e) => { if (e.key === "ArrowRight") setIdx((i) => Math.min(i + 1, deck.slides.length - 1)); if (e.key === "ArrowLeft") setIdx((i) => Math.max(i - 1, 0)); if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deck.slides.length]);
  const dlPDF = () => { const w = window.open("", "_blank"); if (w) { w.document.write(full); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 400); } toast("Opening printable deck - choose 'Save as PDF' (landscape)"); };
  const dlPPTX = async () => { try { await exportPptx(deck, theme, imgUrls); toast("PowerPoint downloaded"); } catch (e) { toast("Couldn't export PPTX"); } };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-3 sm:p-6" onClick={onClose}>
      <div className="flex h-[92vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-2 truncate text-sm font-bold text-slate-800"><Presentation size={16} className="text-violet-600" /> {deck.title}{deck.meetingTypeLabel ? <span className="ml-1 shrink-0 rounded-full bg-violet-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">{deck.meetingTypeLabel}</span> : null}</div>
          <div className="flex items-center gap-2">
            {onRegenerate && <button onClick={onRegenerate} disabled={regenerating} title="Generate a fresh version" className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50">{regenerating ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />} Regenerate</button>}
            <button onClick={dlPDF} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-semibold text-slate-600 hover:bg-slate-50"><Download size={14} /> PDF</button>
            <button onClick={dlPPTX} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500"><Download size={14} /> PowerPoint</button>
            <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
          </div>
        </div>
        <div className="flex flex-1 overflow-hidden">
          <div className="w-44 shrink-0 space-y-2 overflow-y-auto border-r border-slate-200 bg-slate-50 p-3">
            {deck.slides.map((s, i) => (
              <button key={i} onClick={() => setIdx(i)} className={"block w-full overflow-hidden rounded-lg border text-left " + (i === idx ? "border-violet-500 ring-2 ring-violet-200" : "border-slate-200")}>
                <div className="aspect-video w-full" style={{ background: theme.bg }}>
                  <div className="p-2 text-[8px] font-bold leading-tight" style={{ color: theme.heading, fontFamily: theme.fontHead }}>{i + 1}. {(s.title || s.headline || "").slice(0, 60)}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="relative flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-6">
            <iframe title="slide" srcDoc={one} className="aspect-video w-full max-w-3xl rounded-lg bg-white shadow-lg" style={{ border: "none" }} />
            <button onClick={() => setIdx((i) => Math.max(i - 1, 0))} className="absolute left-3 rounded-full bg-white/90 p-2 shadow disabled:opacity-30" disabled={idx === 0}><ChevronLeft size={18} /></button>
            <button onClick={() => setIdx((i) => Math.min(i + 1, deck.slides.length - 1))} className="absolute right-3 rounded-full bg-white/90 p-2 shadow disabled:opacity-30" disabled={idx === deck.slides.length - 1}><ChevronRight size={18} /></button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Review + send (or copy) an AI-drafted follow-up email.
function FollowupModal({ data, meetingId, onClose }) {
  const [subject, setSubject] = useState(data.subject || "");
  const [bodyTxt, setBodyTxt] = useState(data.body || "");
  const [to, setTo] = useState((data.to || []).join(", "));
  const [busy, setBusy] = useState(false);
  const send = async () => {
    const emails = to.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean);
    if (!emails.length) return toast("Add at least one recipient");
    setBusy(true);
    try {
      const r = await fetch("/api/followup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "send", meetingId, subject, body: bodyTxt, to: emails }) });
      const d = await r.json();
      if (r.ok) { toast(`Follow-up sent to ${d.sent} recipient${d.sent === 1 ? "" : "s"}`); onClose(); }
      else toast(d.error === "needScope" ? "Reconnect Google to send email" : "Couldn't send - try again");
    } catch (e) { toast("Network error"); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(`Subject: ${subject}\n\n${bodyTxt}`); toast("Copied to clipboard"); } catch (e) {} };
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div className="flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-800"><Mail size={16} className="text-violet-600" /> {tr("followUpEmail")}</div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><X size={18} /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          <div><label className="text-[12px] font-semibold text-slate-500">{tr("toLabel")}</label><input value={to} onChange={(e) => setTo(e.target.value)} placeholder={tr("emailsCommaSeparated")} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /></div>
          <div><label className="text-[12px] font-semibold text-slate-500">{tr("subject")}</label><input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" /></div>
          <div><label className="text-[12px] font-semibold text-slate-500">{tr("message")}</label><textarea value={bodyTxt} onChange={(e) => setBodyTxt(e.target.value)} rows={12} className="mt-1 w-full resize-none rounded-lg border border-slate-200 p-3 text-sm leading-relaxed outline-none focus:border-violet-400" /></div>
        </div>
        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3">
          <button onClick={copy} className="flex items-center gap-1.5 text-[13px] font-medium text-slate-500 hover:text-slate-700"><Copy size={14} /> {tr("copy")}</button>
          <button onClick={send} disabled={busy} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-60">{busy ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />} {tr("sendFromGmail")}</button>
        </div>
      </div>
    </div>
  );
}

/* ============== OCTO LIVE COACH (premium add-on, not in any plan) ============== */
const LIVE_KIND = {
  coaching: { icon: Target, label: "liveKindCoaching", cls: "bg-violet-100 text-violet-700" },
  agenda: { icon: ListChecks, label: "liveKindAgenda", cls: "bg-sky-100 text-sky-700" },
  objection: { icon: AlertTriangle, label: "liveKindObjection", cls: "bg-amber-100 text-amber-800" },
  question: { icon: HelpCircle, label: "liveKindQuestion", cls: "bg-indigo-100 text-indigo-700" },
  next_step: { icon: CheckCircle2, label: "liveKindNextStep", cls: "bg-emerald-100 text-emerald-700" },
  risk: { icon: Zap, label: "liveKindRisk", cls: "bg-rose-100 text-rose-700" },
};
function LiveCoachLocked() {
  return (
    <div className="mb-5 flex flex-wrap items-start gap-3 rounded-2xl border border-violet-200 bg-gradient-to-br from-violet-50 to-white p-4">
      <div className="rounded-xl bg-violet-600 p-2 text-white"><Lock size={16} /></div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-bold text-slate-900">{tr("liveCoachTitle")}</h3>
          <span className="rounded-full bg-violet-600/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">{tr("premium")}</span>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-slate-600">{tr("liveCoachPitch")}</p>
      </div>
      <a href="mailto:sales@octoplusteam.com?subject=Octo%20Live%20Coach" className="self-center rounded-lg bg-violet-600 px-3.5 py-2 text-[13px] font-semibold text-white transition hover:bg-violet-500">{tr("liveCoachGetAccess")}</a>
    </div>
  );
}
// Floating window: Document Picture-in-Picture (Chrome/Edge 116+) stays on top of every tab and app, so the
// coach follows the user into Meet, Zoom or Teams. Other browsers get a small popup window instead.
const COACH_EXPANDED_KEY = "octo.liveCoach.expanded";
async function openCoachWindow() {
  const width = 380, height = 580;
  let win = null;
  try { if (window.documentPictureInPicture) win = await window.documentPictureInPicture.requestWindow({ width, height }); } catch (e) { win = null; }
  if (!win) win = window.open("", "octo-live-coach", `popup,width=${width},height=${height}`);
  if (!win) return null;
  const doc = win.document;
  doc.title = tr("liveCoachTitle");
  doc.head.querySelectorAll("[data-octo-coach-style]").forEach((n) => n.remove());
  document.head.querySelectorAll('style, link[rel="stylesheet"]').forEach((n) => {
    const c = n.cloneNode(true);
    if (n.href) c.href = n.href; // absolute: the popup is about:blank
    c.setAttribute("data-octo-coach-style", "");
    doc.head.appendChild(c);
  });
  doc.body.innerHTML = "";
  doc.body.style.margin = "0";
  const root = doc.createElement("div");
  doc.body.appendChild(root);
  return { win, root };
}
function LiveDot() {
  return <span className="relative flex h-2.5 w-2.5 shrink-0"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" /></span>;
}
function CoachInsight({ item, onVote }) {
  const k = LIVE_KIND[item.kind] || LIVE_KIND.coaching, K = k.icon;
  let time = "";
  try { time = new Date(item.created_at).toLocaleTimeString(LOC(), { hour: "2-digit", minute: "2-digit" }); } catch (e) { /* no time */ }
  return (
    <div className={"rounded-xl border p-3 " + (item.priority === 1 ? "border-rose-200 bg-rose-50/60" : "border-slate-200 bg-white")}>
      <div className="flex items-center gap-2">
        <span className={"inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold " + k.cls}><K size={11} /> {tr(k.label)}</span>
        {item.source === "deep" && <span className="text-[10.5px] text-slate-400">{tr("liveCoachDeep")}</span>}
        <span className="ml-auto text-[10.5px] text-slate-400">{time}</span>
      </div>
      <div className="mt-1.5 text-[13.5px] font-semibold text-slate-900">{item.title}</div>
      {item.body && <p className="mt-0.5 text-[12.5px] leading-relaxed text-slate-600">{item.body}</p>}
      {item.quote && <p className="mt-1.5 border-l-2 border-slate-200 pl-2 text-[11.5px] italic text-slate-400">"{item.quote}"</p>}
      <div className="mt-2 flex gap-1">
        <button type="button" aria-label={tr("liveCoachUseful")} title={tr("liveCoachUseful")} onClick={() => onVote(item, "up")} className={"rounded-md p-1.5 transition " + (item.feedback === "up" ? "bg-emerald-100 text-emerald-700" : "text-slate-400 hover:bg-slate-100")}><ThumbsUp size={13} /></button>
        <button type="button" aria-label={tr("liveCoachNotUseful")} title={tr("liveCoachNotUseful")} onClick={() => onVote(item, "down")} className={"rounded-md p-1.5 transition " + (item.feedback === "down" ? "bg-rose-100 text-rose-700" : "text-slate-400 hover:bg-slate-100")}><ThumbsDown size={13} /></button>
      </div>
    </div>
  );
}
function CoachInsights({ ins, live, onVote, className }) {
  return (
    <div className={"space-y-2 overflow-y-auto p-3 " + className} aria-live="polite">
      {ins.length === 0
        ? <p className="px-4 py-8 text-center text-[13px] text-slate-400">{live ? tr("liveCoachListening") : tr("liveCoachNone")}</p>
        : [...ins].reverse().map((i) => <CoachInsight key={i.id} item={i} onVote={onVote} />)}
    </div>
  );
}
function CoachTranscript({ segs, className }) {
  const ref = useRef(null);
  useEffect(() => { const el = ref.current; if (el) el.scrollTop = el.scrollHeight; }, [segs.length]);
  return (
    <div ref={ref} className={"overflow-y-auto p-3 text-[12.5px] leading-relaxed " + className}>
      {segs.length === 0
        ? <p className="py-8 text-center text-slate-400">{tr("liveCoachWaitingTranscript")}</p>
        : segs.map((g) => <p key={g.seq} className="mb-1.5"><span className="font-semibold text-slate-700">{g.speaker || tr("liveSpeaker")}: </span><span className="text-slate-600">{g.text}</span></p>)}
    </div>
  );
}
// Compact single-column view for the floating window.
function CoachFloatingView({ ins, segs, session, live, err, onVote }) {
  const [tab, setTab] = useState("tips");
  const tabCls = (on) => "flex-1 rounded-md px-2 py-1.5 text-[12px] font-semibold transition " + (on ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-700");
  return (
    <div className="flex h-screen flex-col bg-white font-sans antialiased">
      <div className="flex items-center gap-2 border-b border-violet-100 bg-gradient-to-r from-violet-50 to-white px-3 py-2.5">
        {live ? <LiveDot /> : <Sparkles size={15} className="text-violet-500" />}
        <h3 className="text-sm font-bold text-slate-900">{tr("liveCoachTitle")}</h3>
        <span className="ml-auto text-[10.5px] text-slate-400">{live ? tr("liveCoachOnlyYou") : tr("liveCoachEnded")}</span>
      </div>
      {session && session.summary ? (
        <div className="max-h-24 overflow-y-auto border-b border-slate-100 px-3 py-2 text-[12px] leading-relaxed text-slate-600"><span className="font-semibold text-slate-800">{tr("liveCoachSummary")}: </span>{session.summary}</div>
      ) : null}
      <div className="flex gap-1 bg-slate-100 p-1">
        <button type="button" className={tabCls(tab === "tips")} onClick={() => setTab("tips")}>{tr("liveCoachTabTips")}{ins.length ? ` (${ins.length})` : ""}</button>
        <button type="button" className={tabCls(tab === "transcript")} onClick={() => setTab("transcript")}>{tr("liveCoachTabTranscript")}</button>
      </div>
      {tab === "tips"
        ? <CoachInsights ins={ins} live={live} onVote={onVote} className="min-h-0 flex-1" />
        : <CoachTranscript segs={segs} className="min-h-0 flex-1" />}
      {err && <p className="px-3 pb-2 text-[11px] text-amber-600">{tr("liveCoachReconnecting")}</p>}
    </div>
  );
}
export function LiveCoachPanel({ meeting, user }) {
  const live = ["joining", "in_call", "recording"].includes(meeting.status);
  const entitled = !!(user && user.liveCoach);
  const [segs, setSegs] = useState([]);
  const [ins, setIns] = useState([]);
  const [session, setSession] = useState(null);
  const [err, setErr] = useState(false);
  const [expanded, setExpanded] = useState(() => { try { return localStorage.getItem(COACH_EXPANDED_KEY) === "1"; } catch (e) { return false; } });
  const [floating, setFloating] = useState(null); // { win, root } while the floating window is open
  const [blocked, setBlocked] = useState(false);
  const cursor = useRef({ seq: -1, id: 0 });
  useEffect(() => {
    if (!entitled || !meeting.real) return undefined;
    let stop = false, timer = null;
    cursor.current = { seq: -1, id: 0 }; setSegs([]); setIns([]); setSession(null);
    const poll = async () => {
      try {
        const r = await fetch("/api/live/feed?meetingId=" + encodeURIComponent(meeting.id) + "&afterSeq=" + cursor.current.seq + "&afterId=" + cursor.current.id, { cache: "no-store" });
        if (!r.ok) throw new Error("feed " + r.status);
        const d = await r.json();
        if (stop) return;
        if (d.entitled) {
          setSession(d.session || null);
          if (d.segments && d.segments.length) { cursor.current.seq = d.segments[d.segments.length - 1].seq; setSegs((p) => [...p, ...d.segments].slice(-400)); }
          if (d.insights && d.insights.length) { cursor.current.id = d.insights[d.insights.length - 1].id; setIns((p) => [...p, ...d.insights]); }
        }
        setErr(false);
      } catch (e) { if (!stop) setErr(true); }
      if (!stop && live) timer = setTimeout(poll, 3000);
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [meeting.id, meeting.real, entitled, live]);
  // The floating window lives as long as this panel: closing it brings the coach back here.
  useEffect(() => {
    if (!floating) return undefined;
    const onClose = () => setFloating(null);
    floating.win.addEventListener("pagehide", onClose);
    return () => { floating.win.removeEventListener("pagehide", onClose); };
  }, [floating]);
  const floatingRef = useRef(null);
  floatingRef.current = floating;
  useEffect(() => () => { const f = floatingRef.current; if (f) try { f.win.close(); } catch (e) { /* already closed */ } }, [meeting.id]);
  const toggleExpanded = () => setExpanded((v) => { try { localStorage.setItem(COACH_EXPANDED_KEY, v ? "0" : "1"); } catch (e) { /* private mode */ } return !v; });
  const openFloating = async () => {
    const f = await openCoachWindow();
    setBlocked(!f);
    if (f) setFloating(f);
  };
  const closeFloating = () => { if (floating) try { floating.win.close(); } catch (e) { /* already closed */ } setFloating(null); };
  const vote = async (item, feedback) => {
    setIns((p) => p.map((x) => (x.id === item.id ? { ...x, feedback } : x)));
    try { await fetch("/api/live/feed", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ insightId: item.id, feedback }) }); } catch (e) { /* best-effort */ }
  };
  if (!meeting.real) return null;
  if (!entitled) return live ? <LiveCoachLocked /> : null;
  if (!live && !session && !ins.length) return null;
  const latest = ins.length ? ins[ins.length - 1] : null;
  const lk = latest ? (LIVE_KIND[latest.kind] || LIVE_KIND.coaching) : null;
  const iconBtn = "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition";
  return (
    <section aria-label={tr("liveCoachTitle")} className="mb-5 overflow-hidden rounded-2xl border border-violet-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 border-b border-violet-100 bg-gradient-to-r from-violet-50 to-white px-4 py-2.5">
        {live ? <LiveDot /> : <Sparkles size={15} className="text-violet-500" />}
        <h3 className="text-sm font-bold text-slate-900">{tr("liveCoachTitle")}</h3>
        <span className="rounded-full bg-violet-600/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-700">{tr("premium")}</span>
        <span className="hidden text-[11px] text-slate-400 sm:inline">{live ? tr("liveCoachOnlyYou") : tr("liveCoachEnded")}</span>
        <div className="ml-auto flex items-center gap-1">
          {live && !floating && (
            <button type="button" onClick={openFloating} title={tr("liveCoachFloatHint")} className={iconBtn + " bg-violet-600 text-white hover:bg-violet-500"}><PictureInPicture2 size={14} /> <span className="hidden sm:inline">{tr("liveCoachFloat")}</span></button>
          )}
          {!floating && (
            <button type="button" onClick={toggleExpanded} aria-expanded={expanded} aria-label={expanded ? tr("liveCoachMinimize") : tr("liveCoachExpand")} title={expanded ? tr("liveCoachMinimize") : tr("liveCoachExpand")} className={iconBtn + " text-slate-500 hover:bg-slate-100"}>{expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}</button>
          )}
        </div>
      </div>
      {floating ? (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-[13px] text-slate-600">
          <PictureInPicture2 size={15} className="text-violet-500" /> {tr("liveCoachInFloat")}
          <button type="button" onClick={closeFloating} className="ml-auto text-[12.5px] font-semibold text-violet-600 hover:text-violet-500">{tr("liveCoachBringBack")}</button>
        </div>
      ) : expanded ? (
        <>
          {session && session.summary ? (
            <div className="border-b border-slate-100 px-4 py-3 text-[13px] leading-relaxed text-slate-600"><span className="font-semibold text-slate-800">{tr("liveCoachSummary")}: </span>{session.summary}</div>
          ) : null}
          <div className="grid md:grid-cols-5">
            <CoachInsights ins={ins} live={live} onVote={vote} className="max-h-[440px] md:col-span-3 md:border-r md:border-slate-100" />
            <CoachTranscript segs={segs} className="max-h-[440px] border-t border-slate-100 md:col-span-2 md:border-t-0" />
          </div>
        </>
      ) : (
        <button type="button" onClick={toggleExpanded} className="flex w-full items-center gap-2 px-4 py-2.5 text-left transition hover:bg-slate-50">
          {latest ? (
            <>
              <span className={"inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold " + lk.cls}><lk.icon size={11} /> {tr(lk.label)}</span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-slate-800">{latest.title}</span>
              {ins.length > 1 && <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-500">{ins.length}</span>}
            </>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13px] text-slate-400">{live ? tr("liveCoachListening") : tr("liveCoachNone")}</span>
          )}
        </button>
      )}
      {blocked && !floating && <p className="px-4 pb-2 text-[11px] text-amber-600">{tr("liveCoachPopupBlocked")}</p>}
      {err && !floating && <p className="px-4 pb-2 text-[11px] text-amber-600">{tr("liveCoachReconnecting")}</p>}
      {floating && createPortal(<CoachFloatingView ins={ins} segs={segs} session={session} live={live} err={err} onVote={vote} />, floating.root)}
    </section>
  );
}

// companyView: a colleague's meeting opened by a company admin or a team member (read-only, from /api/org-meetings).
// canDownload: the company download permission for whoever is reading (undefined = from user.org).
function MeetingDetail({ meeting, onBack, onUpdate, meetings, initialShare, shared, onRename, onDelete, role, shareTok, user, canDownload, companyView }) {
  const allowDownload = canDownload !== undefined ? !!canDownload : !(user?.org && user.org.canDownload === false);
  // Capability matrix (Read.ai parity): Owner (not shared) = all; Editor token = edit+share+manage; Viewer = read-only.
  const canEdit = !shared || role === "Editor";
  const canShare = !shared || role === "Editor";
  const canManage = !shared || role === "Editor";
  const canDelete = !shared; // delete-for-everyone is owner-only
  const [tab, setTab] = useState("notes");
  const [q, setQ] = useState("");
  const [showDesc, setShowDesc] = useState(true);

  // Jump the meeting video to a given second (used by clickable timestamps on action
  // items, highlights, etc.) and scroll it into view.
  const videoRef = useRef(null);
  const seekTo = (sec) => {
    if (sec == null || !Number.isFinite(sec)) return;
    const v = videoRef.current;
    if (!v) return;
    try { v.currentTime = sec; const p = v.play(); if (p && p.catch) p.catch(() => {}); v.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
  };

  const [summaryMode, setSummaryMode] = useState("standard");
  const [menu, setMenu] = useState(null); // header dropdown: "download" | "push" | "more" | null
  const [docBusy, setDocBusy] = useState(false); // generating in the background (button spinner)
  const [docData, setDocData] = useState(null); // { doc, meta } -> opens the modal when ready
  // Which generations already exist for this meeting -> the doc/slides buttons default to OPENING
  // the saved version instead of generating a new one (generation is cached server-side anyway).
  const [saved, setSaved] = useState({ doc: false, deck: false });
  useEffect(() => {
    let ok = true;
    fetch("/api/artifacts?meetingId=" + encodeURIComponent(meeting.id) + (shared ? "&shareToken=" + encodeURIComponent(shareTok || "") : ""))
      .then((r) => (r.ok ? r.json() : null)).then((d) => { if (ok && d) setSaved({ doc: !!d.doc, deck: !!d.deck }); }).catch(() => {});
    return () => { ok = false; };
  }, [meeting.id, shared, shareTok]);
  const [fupBusy, setFupBusy] = useState(false);
  const [fupData, setFupData] = useState(null); // { subject, body, to } -> opens the follow-up modal
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState("");
  const [access, setAccess] = useState([]); // per-person shares [{email,role,name}]
  const [shareOpen, setShareOpen] = useState(false);
  // Opened via the list "⋯ → Share": jump straight into the share modal.
  useEffect(() => { if (initialShare) setShareOpen(true); }, [initialShare, meeting.id]);
  // Load the persisted per-person access list when the share modal opens.
  useEffect(() => { if (shareOpen && canManage) { fetch("/api/report-access?meetingId=" + encodeURIComponent(meeting.id) + (shared ? "&shareToken=" + encodeURIComponent(shareTok || "") : "")).then((r) => (r.ok ? r.json() : { shares: [] })).then((d) => { setAccess(d.shares || []); if (["restricted", "org", "public"].includes(d.linkAccess)) setLinkAccess(d.linkAccess); }).catch(() => {}); } }, [shareOpen, canManage, shared, meeting.id]);
  const setAccessRole = (email, role) => { setAccess((a) => a.map((s) => (s.email === email ? { ...s, role } : s))); fetch("/api/report-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, email, role, shareToken: shared ? shareTok : undefined }) }).catch(() => {}); };
  const removeAccess = (email) => { setAccess((a) => a.filter((s) => s.email !== email)); fetch("/api/report-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, email, remove: true, shareToken: shared ? shareTok : undefined }) }).catch(() => {}); };
  const [addPeople, setAddPeople] = useState([]); // people invited via the Share modal
  const [shareQuery, setShareQuery] = useState("");
  const [linkAccess, setLinkAccess] = useState(meeting.linkAccess || "restricted"); // "restricted" | "org" | "public"
  const changeLinkAccess = (k) => {
    const before = linkAccess;
    setLinkAccess(k);
    // Persist: shared-report enforces the level server-side on every open of the link. Refused: back to before.
    const undo = (key) => { setLinkAccess(before); toast(tr(key)); };
    fetch("/api/share-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, setAccess: k }) })
      .then((r) => {
        if (!r.ok) return undo(r.status === 403 ? "shareExtOff" : "linkSaveFailed");
        toast(k === "public" ? tr("anyoneWithLink") : k === "org" ? tf("linkNowOrg", { company: linkCompanyLabel }) : tr("linkNowRestricted"));
      })
      .catch(() => undo("linkSaveFailed"));
  };
  const [accessOpen, setAccessOpen] = useState(false);
  const [shareStep, setShareStep] = useState(1);
  const [shareMsg, setShareMsg] = useState("");
  const [shareRole, setShareRole] = useState("Viewer");
  const [roleOpen, setRoleOpen] = useState(false);
  const [notify, setNotify] = useState(true);
  const addPerson = (v) => { const x = (v || "").trim().replace(/,$/, ""); if (!x) return; setAddPeople((p) => (p.includes(x) ? p : [...p, x])); setShareQuery(""); };
  const closeShare = () => { setShareOpen(false); setShareStep(1); setShareQuery(""); setShareMsg(""); setAccessOpen(false); setRoleOpen(false); setAddPeople([]); };
  const doShare = async () => {
    const emails = addPeople.filter((p) => /.+@.+\..+/.test(p));
    const dropped = addPeople.length - emails.length;
    const msg = shareMsg;
    closeShare();
    if (dropped > 0) toast(`${dropped} entrad${dropped > 1 ? "as" : "a"} sin email fueron omitidas`);
    if (!emails.length) { if (!dropped) toast("Add an email first"); return; }
    // ONE access write for all emails (parallel per-email writes raced on the shares array and
    // silently dropped people); when notify is on, the access grant + email go together.
    try {
      await fetch("/api/report-access", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, emails, role: shareRole || "Viewer", shareToken: shared ? shareTok : undefined }) });
    } catch (e) {}
    if (notify) {
      toast("Sending email…");
      try {
        const r = await fetch("/api/send-share", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, to: emails, message: msg, role: shareRole, shareToken: shared ? shareTok : undefined }) });
        const d = await r.json();
        if (r.ok && d.sent) toast(tf("reportEmailedTo", { n: d.sent, people: d.sent > 1 ? "people" : "person" }));
        else if (d.error === "needScope") toast("Reconectá Google (permiso de email): Log out e iniciá sesión de nuevo");
        else toast("No se pudo enviar el email: " + (d.detail || d.error || ""));
      } catch (e) { toast("No se pudo enviar el email"); }
    } else {
      toast(tf("reportSharedWith", { n: emails.length, people: emails.length > 1 ? "people" : "person" }));
    }
  };

  // Push-to integrations (free: webhooks + Notion token).
  const [conn, setConn] = useState({});
  const [cfg, setCfg] = useState(null); // integration being configured
  const [cfgA, setCfgA] = useState(""); // webhook URL or Notion token
  const [cfgB, setCfgB] = useState(""); // Notion parent page id
  useEffect(() => { fetch("/api/integrations").then((r) => (r.ok ? r.json() : {})).then((d) => setConn(d.connected || {})).catch(() => {}); }, []);
  const doPush = async (target) => {
    setMenu(null); toast("Pushing…");
    try {
      const r = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, target }) });
      const d = await r.json();
      toast(r.ok ? "Sent ✓" : (d.error === "not_connected" ? "Connect it first" : "Push failed - check the URL/token"));
    } catch (e) { toast("Push failed"); }
  };
  const saveIntegration = async () => {
    if (!cfg) return;
    const config = cfg.kind === "notion" ? { token: cfgA.trim(), parent: cfgB.trim() } : { url: cfgA.trim() };
    if (!(config.url || config.token)) { toast("Paste the URL / token first"); return; }
    try { await fetch("/api/integrations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: cfg.key, config }) }); } catch (e) {}
    setConn((c) => ({ ...c, [cfg.key]: true }));
    const k = cfg.key, name = cfg.name; setCfg(null); setCfgA(""); setCfgB("");
    toast(name + " connected"); doPush(k);
  };
  // Prefer the truly distilled short summary the model now returns (v14+). Older reports keep the
  // legacy behaviour of surfacing the first sentences of the long summary so they stay readable.
  const shortSummary = meeting.summaryShort || (meeting.summary || "").split(/(?<=[.!?])\s+/).slice(0, 2).join(" ");
  // People you can share with: known attendee/share EMAILS (participant names are useless -
  // doShare's email filter silently dropped them) + a few company teammates.
  const COMPANY = /@octoplusteam\.com$/i.test(user?.email || "") ? ["santiago@octoplusteam.com", "nicolas@octoplusteam.com", "team@octoplusteam.com"] : [];
  // Sharing outside the organization takes a deliberate extra step (confirmation), and is off when the company
  // turned it off (the server enforces it too: report-access, send-share, share-link).
  const companyDomains = myCompanyDomains(user);
  const isOutside = (e) => companyDomains.length > 0 && !companyDomains.includes(emailDomainOf(e));
  const externalOff = !!(user?.org && user.org.externalSharing === false);
  // Link levels, Google Docs style. "Anyone at <company>": the company's name, else my own work domain; not offered
  // without one (the server refuses it too: share-link no_company_domain). Public last, with a confirmation.
  const linkCompanyLabel = user?.org?.name || companyDomains[0] || (linkAccess === "org" ? tr("linkYourCompany") : "");
  const linkOptions = [
    { k: "restricted", t: tr("linkRestricted"), d: tr("linkRestrictedDesc"), ic: <Lock size={15} className="text-slate-500" /> },
    ...(linkCompanyLabel ? [{ k: "org", t: tf("linkOrg", { company: linkCompanyLabel }), d: tf("linkOrgDesc", { company: linkCompanyLabel }), ic: <Building2 size={15} className="text-violet-600" /> }] : []),
    { k: "public", t: tr("linkPublic"), d: tr("linkPublicDesc"), ic: <Globe size={15} className="text-emerald-600" /> },
  ];
  const linkCurrent = linkOptions.find((o) => o.k === linkAccess) || linkOptions[0];
  const [extConfirm, setExtConfirm] = useState(null); // { kind: "people", emails } | { kind: "link" }
  const shareCandidates = [...new Set([...(meeting.contacts || []).map((c) => c.email), ...COMPANY])].filter((n) => n && !addPeople.includes(n) && !(externalOff && isOutside(n)))
    .sort((a, b) => Number(isOutside(a)) - Number(isOutside(b)));
  const requestShare = () => {
    const outside = addPeople.filter((p) => /.+@.+\..+/.test(p) && isOutside(p));
    if (outside.length && externalOff) { toast(tf("extBlocked", { emails: outside.join(", ") })); return; }
    if (outside.length) { setExtConfirm({ kind: "people", emails: outside }); return; }
    doShare();
  };
  const requestLinkAccess = (k) => {
    if (k === "public" && linkAccess !== "public") { if (externalOff) { toast(tr("shareExtOff")); return; } setExtConfirm({ kind: "link" }); return; }
    changeLinkAccess(k);
  };
  const outsideTag = (n) => isOutside(n) ? <span className="rounded bg-amber-100 px-1 py-px text-[9.5px] font-semibold uppercase text-amber-800">{tr("externalTag")}</span> : null;
  const shareMatches = shareQuery.trim() ? shareCandidates.filter((n) => n.toLowerCase().includes(shareQuery.trim().toLowerCase())) : [];

  // Persist a manual edit to a report section (one item per line) + optimistic UI update.
  const editField = async (field, raw) => {
    const lines = (typeof raw === "string" ? raw.split("\n") : (raw || [])).map((s) => String(s).trim()).filter(Boolean);
    let value, local;
    if (field === "summary") { value = (typeof raw === "string" ? raw : lines.join("\n")).trim(); local = { summary: value }; }
    else if (field === "next_steps") { value = lines.map((task, i) => ({ task, t: (meeting.nextSteps[i] && meeting.nextSteps[i].t) || "" })); local = { nextSteps: value.map((s) => ({ ...s, at: tsToSeconds(s.t) })) }; }
    else if (field === "action_items") { value = lines.map((task, i) => ({ owner: (meeting.actionItems[i] || {}).owner || "", task, due: (meeting.actionItems[i] || {}).due || "", t: (meeting.actionItems[i] || {}).t || "" })); local = { actionItems: value.map((a) => ({ ...a, at: tsToSeconds(a.t), done: false })) }; }
    else if (field === "key_questions") { value = lines.map((qq, i) => ({ q: qq, a: (meeting.keyQA[i] || {}).a || "", t: (meeting.keyQA[i] || {}).t || "" })); local = { keyQA: value.map((k) => ({ ...k, at: tsToSeconds(k.t) })), keyQuestions: value.map((k) => k.q) }; }
    else return;
    try { await fetch("/api/report-field", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, field, value, shareToken: shared ? shareTok : undefined }) }); } catch (e) {}
    if (onUpdate) onUpdate(meetings.map((m) => (m.id === meeting.id ? { ...m, ...local } : m)));
    toast(tr("saved"));
  };

  // Colored markers for the video timeline - chapters, key questions, action items, highlights.
  const markers = useMemo(() => [
    ...(meeting.chapters || []).filter((c) => c.at != null).map((c) => ({ at: c.at, type: "chapter", label: c.title })),
    ...(meeting.keyQA || []).filter((q2) => q2.at != null).map((q2) => ({ at: q2.at, type: "question", label: q2.q })),
    ...(meeting.actionItems || []).filter((a) => a.at != null).map((a) => ({ at: a.at, type: "action", label: a.task })),
    ...(meeting.highlights || []).filter((h) => h.at != null).map((h) => ({ at: h.at, type: "highlight", label: h.text })),
  ].sort((a, b) => a.at - b.at), [meeting]);

  // Check-off state lives in the viewer's localStorage, not the server: it is a personal
  // "to-do" view of the shared action items. Keyed by meeting id + a stable item fingerprint
  // (task + owner + timestamp) so a re-ordered list keeps the right rows checked.
  const checkedKey = meeting.id ? `octomeet:ai_done:${meeting.id}` : null;
  const itemKey = (it) => (it.task || "") + "|" + (it.owner || "") + "|" + (it.t || "");
  const [checkedLocal, setCheckedLocal] = useState({});
  useEffect(() => {
    if (!checkedKey || typeof window === "undefined") { setCheckedLocal({}); return; }
    try { setCheckedLocal(JSON.parse(window.localStorage.getItem(checkedKey) || "{}") || {}); }
    catch { setCheckedLocal({}); }
  }, [checkedKey]);
  const isDone = (it) => !!checkedLocal[itemKey(it)];
  const toggleItem = (idx) => {
    const it = meeting.actionItems[idx];
    if (!it) return;
    const key = itemKey(it);
    const next = { ...checkedLocal };
    if (next[key]) delete next[key]; else next[key] = true;
    setCheckedLocal(next);
    if (checkedKey && typeof window !== "undefined") {
      try { window.localStorage.setItem(checkedKey, JSON.stringify(next)); } catch {}
    }
  };
  // Participant displays drop unresolved "Speaker X"/"Guest" placeholders; if EVERY participant
  // is a placeholder, fall back to the raw list so the section is never blank.
  const realParts = (meeting.participants || []).filter((p) => p && !isPlaceholderName(p.name));
  // Re-normalize talk % over exactly the speakers we SHOW: the stored talkPct was a share of the
  // full diarized set (incl. placeholder speakers we hide), so the visible subset summed to <100
  // (e.g. 8% + 42% = 50%). Largest-remainder rounding makes the shown values total exactly 100.
  const normalizeTalk = (parts) => {
    const sum = parts.reduce((a, p) => a + (p.talkPct || 0), 0);
    if (!sum) return parts;
    const raw = parts.map((p) => ({ p, exact: ((p.talkPct || 0) / sum) * 100 }));
    const out = raw.map((r) => ({ ...r, floor: Math.floor(r.exact) }));
    let residual = 100 - out.reduce((a, r) => a + r.floor, 0);
    out.sort((a, b) => (b.exact - b.floor) - (a.exact - a.floor));
    for (let i = 0; i < out.length && residual > 0; i++, residual--) out[i].floor += 1;
    const byP = new Map(out.map((r) => [r.p, r.floor]));
    return parts.map((p) => ({ ...p, talkPct: byP.get(p) }));
  };
  const displayParts = normalizeTalk(realParts.length ? realParts : (meeting.participants || []));
  // Full name (name + last name) for each speaker/participant: match the (often first-name-only)
  // detected label to a calendar attendee and take the fuller of the two. New recordings already carry
  // full names from the roster; this also upgrades older ones whenever the calendar has the full name.
  const fullNameMap = useMemo(() => {
    const atts = (meeting.attendees || []).map((a) => (typeof a === "string" ? { email: String(a).toLowerCase(), name: "" } : { email: String((a && a.email) || "").toLowerCase(), name: (a && a.name) || "" }));
    const map = {};
    const add = (nm) => { if (!nm || map[nm]) return; let best = null, bs = 0; for (const a of atts) { const sc = matchScore(nm, a); if (sc > bs) { bs = sc; best = a; } } map[nm] = (best && best.name) ? preferName(best, nm) : nm; };
    (meeting.participants || []).forEach((p) => add(p && p.name));
    (meeting.transcript || []).forEach((t) => add(t && t.speaker));
    return map;
  }, [meeting]);
  const fullNameOf = (nm) => (nm && fullNameMap[nm]) || nm;
  const filteredTurns = meeting.transcript.filter((t) => !q || (t.text + " " + t.speaker).toLowerCase().includes(q.toLowerCase()));
  const speakerIdx = {};
  meeting.participants.forEach((p, i) => (speakerIdx[p.name] = i));

  // Deterministic coaching metrics from the real transcript.
  const transcriptText = meeting.transcript.map((t) => t.text).join(" ");
  const totalWords = transcriptText.split(/\s+/).filter(Boolean).length;
  // Only genuine disfluencies (dropped ambiguous content words like "like/actually").
  const fillerCount = (transcriptText.match(/\b(um+|uh+|er+|mm+|hmm+|you know|i mean)\b/gi) || []).length;
  const fillerPct = totalWords ? Math.round((fillerCount / totalWords) * 1000) / 10 : 0;
  // Count real questions: sentences ending in "?" OR starting with an interrogative word
  // (works even when ASR omits "?"). No silent fallback to keyQuestions.
  const qLead = /^(who|what|when|where|why|how|do|does|did|are|is|was|were|can|could|would|should|will|shall|may|might|have|has|had|am|quién|qué|cuándo|dónde|por qué|cómo|cuál|puede|podría)\b/i;
  const questionsAsked = transcriptText
    ? transcriptText.split(/(?<=[.?!])\s+|\n+/).filter((s) => /\?/.test(s) || qLead.test(s.trim())).length
    : 0;
  const wpmParts = meeting.participants.filter((p) => p.wpm);
  const avgWpm = wpmParts.length ? Math.round(wpmParts.reduce((s, p) => s + p.wpm, 0) / wpmParts.length) : null;

  const TABS = [
    { k: "notes", label: tr("notes"), icon: FileText },
    { k: "transcript", label: tr("transcript"), icon: MessageSquareText },
    { k: "deepdive", label: tr("deepDive"), icon: BarChart3 },
    { k: "pitch", label: tr("pitchAnalysis"), icon: Target },
    { k: "coaching", label: tr("coachingTab"), icon: Presentation },
    { k: "highlights", label: tr("highlightsTab"), icon: Sparkles },
    { k: "chapters", label: tr("chaptersTopics"), icon: ListChecks },
  ];

  const fileBase = () => meeting.title.replace(/[^a-z0-9]+/gi, "_");
  const reportLines = () => [
    `# ${meeting.title}`,
    `${fmtDateShort(meeting.date)} · ${meeting.timeStart} - ${meeting.timeEnd} · ${meeting.source}`,
    `Octo Score ${meeting.scores.overall} · Engagement ${meeting.scores.engagement} · Sentiment ${meeting.scores.sentiment}`,
    "", "## Summary", meeting.summary,
    "", "## Action Items", ...meeting.actionItems.map((a) => `- ${a.task}${a.owner ? " (" + a.owner + ")" : ""}`),
    "", "## Key Questions", ...meeting.keyQuestions.map((q) => `- ${q}`),
    "", "## Transcript", ...meeting.transcript.map((tt) => `[${tt.t}] ${tt.speaker}: ${tt.text}`),
  ].join("\n");
  const esc = (s) => String(s || "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const reportHtml = () => `<html><head><meta charset="utf-8"><title>${esc(meeting.title)}</title><style>body{font-family:Arial,Helvetica,sans-serif;color:#1e1b2e;max-width:760px;margin:28px auto;line-height:1.55;padding:0 16px}h1{color:#5b21b6;margin-bottom:2px}h2{color:#6d28d9;border-bottom:1px solid #eee;padding-bottom:4px;margin-top:22px}.meta{color:#666;font-size:13px}li{margin:3px 0}</style></head><body>`
    + `<h1>${esc(meeting.title)}</h1><div class="meta">${esc(fmtDateShort(meeting.date))} · ${esc(meeting.timeStart)} - ${esc(meeting.timeEnd)} · ${esc(meeting.source)} · Read Score ${meeting.scores.overall}</div>`
    + `<h2>Summary</h2><p>${esc(meeting.summary).replace(/\n/g, "<br>")}</p>`
    + `<h2>Action Items</h2><ul>${meeting.actionItems.map((a) => `<li>${esc(a.task)}${a.owner ? " (" + esc(a.owner) + ")" : ""}</li>`).join("")}</ul>`
    + `<h2>Key Questions</h2><ul>${meeting.keyQuestions.map((qq) => `<li>${esc(qq)}</li>`).join("")}</ul>`
    + `<h2>Transcript</h2>${meeting.transcript.map((tt) => `<p><b>${esc(tt.speaker)}</b> <span class="meta">${esc(tt.t)}</span><br>${esc(tt.text)}</p>`).join("")}`
    + `</body></html>`;
  const dl = (name, content, mime) => { const url = URL.createObjectURL(new Blob([content], { type: mime })); const a = document.createElement("a"); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
  // AI Smart Document: Claude builds a polished, well-structured doc (PDF + Word) from the meeting.
  const genDoc = async (regenerate) => {
    setMenu(null);
    if (docBusy) return;
    setDocBusy(true); // generate in the background - the button shows "Generating…", you can keep working
    try {
      const r = await fetch("/api/document", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, shareToken: shared ? shareTok : undefined, regenerate: !!regenerate }) });
      const d = await r.json();
      if (r.status === 429) { toast("You've hit your plan's limit for AI documents - upgrade in Plans for more."); return; }
      if (!r.ok || !d.doc) { toast("Couldn't generate the document - try again"); return; }
      setSaved((s) => ({ ...s, doc: true })); // a saved version now exists -> button becomes "Open doc"
      setDocData({ doc: d.doc, meta: d.meta || { title: meeting.title, date: meeting.date } }); // opens the modal (saved or fresh)
    } catch (e) { toast("Network error"); } finally { setDocBusy(false); }
  };
  const genFollowup = async () => {
    if (fupBusy) return;
    setFupBusy(true);
    try {
      const r = await fetch("/api/followup", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "draft", meetingId: meeting.id }) });
      const d = await r.json();
      if (!r.ok) { toast("Couldn't draft the email - try again"); return; }
      setFupData({ subject: d.subject || "", body: d.body || "", to: d.to || [] });
    } catch (e) { toast("Network error"); } finally { setFupBusy(false); }
  };
  const doDownload = (kind) => {
    if (!allowDownload) return;
    setMenu(null);
    const base = fileBase();
    if (kind === "md") dl(base + ".md", reportLines(), "text/markdown");
    else if (kind === "txt") dl(base + ".txt", reportLines(), "text/plain");
    else if (kind === "doc") dl(base + ".doc", reportHtml(), "application/msword");
    else if (kind === "transcript") dl(base + "_transcript.txt", meeting.transcript.map((tt) => `[${tt.t}] ${tt.speaker}: ${tt.text}`).join("\n"), "text/plain");
    else if (kind === "video") { if (meeting.video) { const a = document.createElement("a"); a.href = videoDownloadUrl(meeting.video); a.download = base + (meeting.audioOnly ? ".m4a" : ".mp4"); a.target = "_blank"; a.click(); } else toast("No recording to download"); return; }
    else if (kind.startsWith("dubvid:")) { const lang = kind.slice(7); const a = document.createElement("a"); a.href = `/api/dub?meetingId=${encodeURIComponent(meeting.id)}&lang=${encodeURIComponent(lang)}&download=1${shared && shareTok ? "&share=" + encodeURIComponent(shareTok) : ""}`; a.download = base + "_" + lang + ".mp4"; a.target = "_blank"; a.click(); return; }
    else if (kind === "pdf") { const w = window.open("", "_blank"); if (w) { w.document.write(reportHtml()); w.document.close(); setTimeout(() => { try { w.focus(); w.print(); } catch (e) {} }, 350); } toast("Opening printable report - choose 'Save as PDF'"); return; }
    toast(tr("downloaded"));
  };
  // Video downloads: Original plus any dubbed language (so a user can grab one or several versions).
  const DUB_DL_LABELS = { es: "Español", en: "English", pt: "Português", fr: "Français", de: "Deutsch", it: "Italiano", ja: "日本語", ko: "한국어", zh: "中文", hi: "हिन्दी", ru: "Русский", ar: "العربية" };
  const readyDubs = Object.keys(meeting.dubs || {}).filter((k) => meeting.dubs[k] && meeting.dubs[k].status === "dubbed");
  const DOWNLOAD_OPTS = [
    { k: "pdf", label: tr("reportDownloadPdf") }, { k: "doc", label: "Word (.doc)" }, { k: "md", label: "Markdown (.md)" },
    { k: "txt", label: tr("reportPlainText") }, { k: "transcript", label: tr("transcript") + " (.txt)" },
    { k: "video", label: readyDubs.length ? "Video - " + tr("original") + " (.mp4)" : "Video (.mp4)" },
    ...readyDubs.map((code) => ({ k: "dubvid:" + code, label: "Video - " + (DUB_DL_LABELS[code] || code.toUpperCase()) + " (.mp4)" })),
  ];
  const PUSH_OPTS = [
    { key: "confluence", name: "Confluence", brand: "confluence", kind: "webhook" },
    { key: "hubspot", name: "HubSpot", brand: "hubspot", kind: "webhook" },
    { key: "notion", name: "Notion", brand: "notion", kind: "notion" },
    { key: "salesforce", name: "Salesforce", brand: "salesforce", kind: "webhook" },
    { key: "slack", name: "Slack", brand: "slack", kind: "slack" },
    { key: "webhooks", name: "Webhooks", brand: "zapier", kind: "webhook" },
  ];
  const shareReport = async () => {
    let url = window.location.href;
    try { const r = await fetch("/api/share-link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id }) }); const d = await r.json(); if (r.ok && d.url) url = d.url; } catch (e) {}
    try {
      await navigator.clipboard.writeText(url);
      toast(linkAccess === "public" ? tr("linkCopiedPublic") : linkAccess === "org" ? tf("linkCopiedOrg", { company: linkCompanyLabel }) : tr("linkCopiedRestricted"));
    } catch (e) { toast(tr("linkCopyFailed")); }
  };

  return (
    <div className="flex flex-1 overflow-hidden">
      <div className="flex-1 overflow-y-auto">
      <div className="border-b border-slate-200 bg-white px-6 py-3">
        <div className="flex items-center justify-between">
          {shared && !companyView
            ? <span className="text-sm font-semibold text-slate-700">{meeting.title}</span>
            : <div className="flex min-w-0 items-center gap-3">
                <button onClick={onBack} className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-800"><ArrowLeft size={16} className="shrink-0" /> <span className="truncate">{meeting.title}</span></button>
                {companyView && <span className="flex shrink-0 items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[11.5px] font-medium text-slate-600"><Eye size={12} /> {tf("oaReadOnly", { name: companyView.ownerName })}</span>}
              </div>}
          <div className="flex items-center gap-2">
            {/* AI Document - Claude builds a polished, well-structured doc (PDF + Word) */}
            {!companyView && <div className="group relative">
              <button onClick={() => genDoc(false)} disabled={docBusy} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:opacity-70">{docBusy ? <><Loader2 size={14} className="animate-spin" /> {tr("generating")}</> : saved.doc ? <><FileText size={14} /> {tr("openDoc")}</> : <><Sparkles size={14} /> {tr("aiDoc")}</>}</button>
              <div className="pointer-events-none absolute right-0 top-full z-50 mt-1.5 w-56 rounded-lg bg-slate-900 px-3 py-2 text-left text-[11.5px] font-normal leading-snug text-white opacity-0 shadow-xl transition group-hover:opacity-100">
                {saved.doc ? tr("openDoc") + " - " + tr("docTipShort") : tr("docTipShort")}
              </div>
            </div>}
            {/* Write a follow-up email (owner only - sends from their Gmail) */}
            {!shared && <button onClick={genFollowup} disabled={fupBusy} title="Draft a follow-up email from this meeting" className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60">{fupBusy ? <><Loader2 size={14} className="animate-spin" /> Drafting…</> : <><Mail size={14} /> Follow-up</>}</button>}
            {/* Download dropdown - everyone with access (incl. Viewer), unless the company turned downloads off */}
            {allowDownload && <div className="relative">
              <button onClick={() => setMenu(menu === "download" ? null : "download")} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50"><Download size={14} /> {tr("download")} <ChevronDown size={13} /></button>
              {menu === "download" && (<>
                <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
                <div className="absolute right-0 z-50 mt-1 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl">
                  {DOWNLOAD_OPTS.map((o) => <button key={o.k} onClick={() => doDownload(o.k)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Download size={13} className="text-violet-400" /> {o.label}</button>)}
                </div></>)}
            </div>}
            {/* Push to dropdown - Owner only */}
            {!shared && <div className="relative">
              <button onClick={() => setMenu(menu === "push" ? null : "push")} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50"><Send size={14} /> Push to… <ChevronDown size={13} /></button>
              {menu === "push" && (<>
                <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
                <div className="absolute right-0 z-50 mt-1 w-72 rounded-xl border border-slate-200 bg-white p-2 shadow-2xl">
                  {PUSH_OPTS.map((o) => (
                    <div key={o.key} className="flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-50">{o.brand === "confluence" ? <LayoutGrid size={16} className="text-sky-600" /> : o.brand === "zapier" ? <Zap size={16} className="text-orange-500" /> : <BrandIcon name={o.brand} size={18} />}</span>
                      <span className="flex-1 text-[13px] font-medium text-slate-700">{o.name}{conn[o.key] && <span className="ml-1.5 text-[10px] font-semibold text-emerald-600">connected</span>}</span>
                      {conn[o.key]
                        ? <button onClick={() => doPush(o.key)} className="rounded-lg bg-violet-600 px-3 py-1 text-[12px] font-semibold text-white hover:bg-violet-500">Push</button>
                        : <button onClick={() => { setMenu(null); setCfg(o); setCfgA(""); setCfgB(""); }} className="rounded-lg border border-slate-200 px-3 py-1 text-[12px] font-semibold text-slate-600 hover:bg-slate-50">Add</button>}
                    </div>
                  ))}
                </div></>)}
            </div>}
            {canShare && <button onClick={() => { setShareOpen(true); setShareStep(1); }} className="flex items-center gap-1.5 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500"><Share2 size={14} /> {tr("share")}</button>}
            {/* 3-dots: Rename / Remove Report - Owner only */}
            {!shared && <div className="relative">
              <button onClick={() => setMenu(menu === "more" ? null : "more")} className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"><MoreVertical size={18} /></button>
              {menu === "more" && (<>
                <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
                <div className="absolute right-0 z-50 mt-1 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-2xl">
                  <button onClick={() => { setMenu(null); setRenameVal(meeting.title); setRenaming(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Pencil size={15} className="text-slate-400" /> Rename Report</button>
                  {canDelete && <button onClick={() => { setMenu(null); if (window.confirm("Delete this report? This cannot be undone.")) onDelete && onDelete(meeting); }} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-rose-600 hover:bg-rose-50"><Trash2 size={15} /> Remove Report</button>}
                </div></>)}
            </div>}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-slate-400">
          <span className="flex items-center gap-1"><Calendar size={12} /> {fmtDateShort(meeting.date)}</span>
          <span className="flex items-center gap-1"><Clock size={12} /> {meeting.timeStart} - {meeting.timeEnd}</span>
          <span className="flex items-center gap-1"><Video size={12} /> {meeting.source}</span>
          <span className="flex items-center gap-1"><Users size={12} /> {displayParts.map((p) => fullNameOf(p.name)).join(", ")}</span>
        </div>
      </div>

      {shareOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={closeShare}>
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-4 flex items-center gap-3">
              {shareStep === 2 && <button onClick={() => setShareStep(1)} className="text-slate-400 hover:text-slate-700"><ArrowLeft size={18} /></button>}
              <h3 className="text-base font-bold text-slate-900">Share Report</h3>
              <button onClick={closeShare} className="ml-auto text-slate-400 hover:text-slate-700"><X size={18} /></button>
            </div>
            {shareStep === 1 ? (
              <>
                <div className="relative mb-3">
                  {/* combined input: selected chips + free text — add ANY email/name */}
                  <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-violet-300 px-2 py-2">
                    {addPeople.map((n) => <span key={n} className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-1 text-[12px] font-medium text-slate-700">{n}<button onClick={() => setAddPeople((p) => p.filter((x) => x !== n))}><X size={12} /></button></span>)}
                    <input value={shareQuery} onChange={(e) => setShareQuery(e.target.value)}
                      onKeyDown={(e) => { if ((e.key === "Enter" || e.key === ",") && shareQuery.trim()) { e.preventDefault(); addPerson(shareQuery); } else if (e.key === "Backspace" && !shareQuery && addPeople.length) { setAddPeople((p) => p.slice(0, -1)); } }}
                      placeholder={addPeople.length ? "Add more…" : "Add people by name or email…"} className="min-w-[160px] flex-1 bg-transparent py-0.5 text-sm outline-none" autoFocus />
                  </div>
                  {shareQuery.trim() && (
                    <div className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
                      {!addPeople.includes(shareQuery.trim()) && (
                        <button onClick={() => addPerson(shareQuery)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><Plus size={14} className="text-violet-500" /> Share with: <span className="font-medium">{shareQuery.trim()}</span></button>
                      )}
                      {shareMatches.map((n) => <button key={n} onClick={() => addPerson(n)} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] text-slate-700 hover:bg-slate-50"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-[10px] font-bold text-violet-700">{initialsOf(n)}</span>{n}</button>)}
                    </div>
                  )}
                </div>
                {!shareQuery.trim() && shareCandidates.length > 0 && (
                  <div className="mb-3 flex flex-wrap gap-2">
                    {shareCandidates.slice(0, 6).map((n) => <button key={n} onClick={() => addPerson(n)} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] text-slate-600 hover:bg-slate-50"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[9px] font-bold text-slate-500">{initialsOf(n)}</span><span className="max-w-[120px] truncate">{n}</span>{outsideTag(n)}<Plus size={13} className="text-slate-400" /></button>)}
                  </div>
                )}
                {false && (
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {addPeople.map((n) => <span key={n} className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-[12px] font-medium text-violet-700">{n}<button onClick={() => setAddPeople((p) => p.filter((x) => x !== n))}><X size={12} /></button></span>)}
                  </div>
                )}
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Who has access</div>
                <div className="mb-4 max-h-40 space-y-1 overflow-y-auto">
                  <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
                    <Avatar name={user?.name || user?.email || "You"} email={user?.email} picture={user?.picture} size={28} />
                    <div className="flex-1"><div className="text-[13px] font-medium text-slate-700">{user?.name || "You"}</div><div className="text-[11px] text-slate-400">Owner</div></div>
                    <span className="text-[12px] text-slate-400">Owner</span>
                  </div>
                  {(() => {
                    // Individuals = the DEDUPED meeting people (name + email, no "Speaker X"
                    // placeholders, no invite/speaker duplicates) merged with the explicitly-
                    // shared people (persisted roles/tokens override). Owner is shown above.
                    const map = {};
                    meetingPeople(meeting).people.forEach((p) => {
                      if (p.email && user && p.email === user.email) return;
                      if (!p.email && user && p.name === user.name) return;
                      const key = p.email || p.name;
                      map[key] = { key, name: p.name || p.email, email: p.email || "", sub: p.email || "no email on file", role: "Viewer", token: null };
                    });
                    (access || []).forEach((s) => { map[s.email] = { key: s.email, name: s.name || s.email, email: s.email, picture: s.picture || "", sub: s.email, role: s.role || "Viewer", token: s.token }; });
                    const list = Object.values(map);
                    if (!list.length) return null;
                    return (
                      <>
                        <div className="px-2 pt-1.5 text-[11px] font-semibold text-slate-400">Individuals</div>
                        {list.map((s) => (
                          <div key={s.key} className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
                            <Avatar name={s.name} email={s.email || s.key} picture={s.picture || ((user && s.email && s.email === user.email) ? user.picture : undefined)} size={28} />
                            <div className="min-w-0 flex-1"><div className="truncate text-[13px] font-medium text-slate-700">{s.name}</div>{s.sub && <div className="truncate text-[11px] text-slate-400">{s.sub}</div>}</div>
                            {s.token && <button onClick={() => { try { navigator.clipboard.writeText(window.location.origin + "/?share=" + s.token); toast(s.role + " link copied"); } catch (e) {} }} title={"Copy this person's " + s.role + " link"} className="shrink-0 text-slate-400 transition hover:text-violet-600"><Link2 size={15} /></button>}
                            <RoleDropdown role={s.role} onChange={(r) => setAccessRole(s.key, r)} onRemove={() => removeAccess(s.key)} />
                          </div>
                        ))}
                      </>
                    );
                  })()}
                </div>
                <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{tr("linkAccessTitle")}</div>
                <div className="relative">
                  <button onClick={() => setAccessOpen((o) => !o)} className="flex w-full items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-left hover:bg-slate-50">
                    {linkCurrent.ic}
                    <div className="flex-1"><div className="text-[13px] font-medium text-slate-700">{linkCurrent.t}</div><div className="text-[11px] text-slate-400">{linkCurrent.d}</div></div>
                    <ChevronDown size={15} className="text-slate-400" />
                  </button>
                  {accessOpen && (
                    <div className="absolute z-10 mt-1 w-full rounded-lg border border-slate-200 bg-white py-1 shadow-xl">
                      {linkOptions.map((o) => (
                        <button key={o.k} onClick={() => { requestLinkAccess(o.k); setAccessOpen(false); }} disabled={o.k === "public" && externalOff} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                          {o.ic}<div className="flex-1"><div className="text-[13px] font-medium text-slate-700">{o.t}</div><div className="text-[11px] text-slate-400">{o.k === "public" && externalOff ? tr("shareExtOff") : o.d}</div></div>{linkAccess === o.k && <Check size={15} className="text-violet-600" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="mt-5 flex items-center justify-between">
                  <button onClick={shareReport} className="flex items-center gap-1.5 text-[13px] font-medium text-violet-600 hover:text-violet-700"><Link2 size={14} /> Copy link</button>
                  <button onClick={() => (addPeople.length ? setShareStep(2) : requestShare())} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">{addPeople.length ? "Next" : "Done"}</button>
                </div>
              </>
            ) : (
              <>
                <div className="mb-3 flex flex-wrap gap-1.5 rounded-lg border border-slate-200 p-2">
                  {addPeople.length ? addPeople.map((n) => <span key={n} className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-[12px] font-medium text-slate-700">{n}<button onClick={() => setAddPeople((p) => p.filter((x) => x !== n))}><X size={12} /></button></span>) : <span className="px-1 text-[13px] text-slate-400">No one selected</span>}
                </div>
                <div className="mb-3 flex items-center gap-3">
                  <div className="relative">
                    <button onClick={() => setRoleOpen((o) => !o)} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] text-slate-600 hover:bg-slate-50"><HelpCircle size={14} className="text-slate-400" />{shareRole} <ChevronDown size={13} /></button>
                    {roleOpen && (<div className="absolute z-10 mt-1 w-40 rounded-lg border border-slate-200 bg-white py-1 shadow-xl">{["Viewer", "Commenter", "Editor"].map((r) => <button key={r} onClick={() => { setShareRole(r); setRoleOpen(false); }} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] text-slate-700 hover:bg-slate-50">{r}{shareRole === r && <Check size={14} className="text-violet-600" />}</button>)}</div>)}
                  </div>
                  <button onClick={() => setNotify((v) => !v)} className="flex items-center gap-2 text-[13px] text-slate-600">
                    <span className={"flex h-4 w-4 items-center justify-center rounded border " + (notify ? "border-violet-600 bg-violet-600" : "border-slate-300")}>{notify && <Check size={11} className="text-white" />}</span> Notify via email
                  </button>
                </div>
                <textarea value={shareMsg} onChange={(e) => setShareMsg(e.target.value)} placeholder="Add a message (optional)" rows={3} className="mb-4 w-full rounded-lg border border-slate-200 p-2.5 text-sm outline-none focus:border-violet-400" />
                {shareCandidates.length > 0 && (
                  <>
                    <div className="mb-2 border-t border-slate-100 pt-3 text-[13px] font-bold text-slate-800">More Sharing Suggestions</div>
                    <div className="mb-2 flex flex-wrap gap-2">
                      {shareCandidates.slice(0, 6).map((n) => (
                        <button key={n} onClick={() => setAddPeople((p) => [...p, n])} className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[12px] text-slate-700 hover:bg-slate-50"><span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[9px] font-bold text-slate-500">{initialsOf(n)}</span><span className="max-w-[130px] truncate">{n}</span>{outsideTag(n)}<Plus size={13} className="text-slate-400" /></button>
                      ))}
                    </div>
                  </>
                )}
                <div className="mt-4 flex justify-end border-t border-slate-100 pt-3">
                  <button onClick={requestShare} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">Share Report</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {extConfirm && <ConfirmDialog title={tr("extConfirmTitle")} confirmLabel={tr("extConfirmCta")}
        body={extConfirm.kind === "link" ? tr("extConfirmLink") : tf("extConfirmPeople", { emails: extConfirm.emails.join(", ") })}
        onCancel={() => setExtConfirm(null)}
        onConfirm={() => { const c = extConfirm; setExtConfirm(null); if (c.kind === "link") changeLinkAccess("public"); else doShare(); }} />}
      {renaming && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={() => setRenaming(false)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-3 text-base font-bold text-slate-900">Rename Report</h3>
            <input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && renameVal.trim()) { onRename && onRename(meeting, renameVal.trim()); setRenaming(false); toast("Renamed"); } }} autoFocus className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setRenaming(false)} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={() => { if (renameVal.trim()) { onRename && onRename(meeting, renameVal.trim()); setRenaming(false); toast("Renamed"); } }} disabled={!renameVal.trim()} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500 disabled:bg-slate-200 disabled:text-slate-400">Save</button>
            </div>
          </div>
        </div>
      )}
      {cfg && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={() => setCfg(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-50">{cfg.brand === "confluence" ? <LayoutGrid size={18} className="text-sky-600" /> : cfg.brand === "zapier" ? <Zap size={18} className="text-orange-500" /> : <BrandIcon name={cfg.brand} size={20} />}</span>
              <h3 className="text-base font-bold text-slate-900">Connect {cfg.name}</h3>
              <button onClick={() => setCfg(null)} className="ml-auto text-slate-400 hover:text-slate-700"><X size={18} /></button>
            </div>
            {cfg.kind === "notion" ? (
              <>
                <label className="text-[12px] font-medium text-slate-500">Notion integration token</label>
                <input value={cfgA} onChange={(e) => setCfgA(e.target.value)} placeholder="secret_…" className="mb-3 mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
                <label className="text-[12px] font-medium text-slate-500">Parent page ID</label>
                <input value={cfgB} onChange={(e) => setCfgB(e.target.value)} placeholder="paste the 32-char page id" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">Free: create an integration at notion.so/my-integrations, share a page with it, and paste the token + that page's ID. OctoMeet will add a report sub-page.</p>
              </>
            ) : (
              <>
                <label className="text-[12px] font-medium text-slate-500">{cfg.kind === "slack" ? "Slack Incoming Webhook URL" : "Webhook URL"}</label>
                <input value={cfgA} onChange={(e) => setCfgA(e.target.value)} placeholder="https://…" className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-violet-400" />
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{cfg.kind === "slack" ? "Free: create a Slack Incoming Webhook (api.slack.com/messaging/webhooks) and paste it here." : cfg.key === "webhooks" ? "Any endpoint that accepts a POST (Discord webhook, your server, etc.). The report is sent as JSON." : `Free: paste a Zapier/Make webhook that creates the ${cfg.name} record. The report is POSTed as JSON.`}</p>
              </>
            )}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setCfg(null)} className="rounded-lg border border-slate-200 px-3 py-2 text-[13px] font-medium text-slate-600 hover:bg-slate-50">Cancel</button>
              <button onClick={saveIntegration} className="rounded-lg bg-violet-600 px-4 py-2 text-[13px] font-semibold text-white hover:bg-violet-500">Connect &amp; push</button>
            </div>
          </div>
        </div>
      )}

      {meeting.status && meeting.status !== "done" && (
        <div className={"flex items-center gap-3 border-b px-6 py-3 " + (["recording", "error"].includes(meeting.status) ? "border-rose-200 bg-rose-50" : "border-violet-200 bg-violet-50")}>
          {meeting.status === "recording"
            ? <span className="relative flex h-2.5 w-2.5"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-75" /><span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" /></span>
            : <StatusBadge status={meeting.status} captureMode={meeting.captureMode} />}
          <span className="text-sm font-medium text-slate-700">{statusSummary(meeting.status, meeting.captureMode, meeting.error)}</span>
          {meeting.status === "skipped" && zoomNeedsConnect(meeting.error) && <a href={ZOOM_CONNECT_URL} className="ml-auto shrink-0 rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("connectZoom")}</a>}
        </div>
      )}

      <div className="mx-auto max-w-5xl px-6 py-5">
        {!shared && <LiveCoachPanel meeting={meeting} user={user} />}
        {meeting.video ? (
          <div className="mb-5">
            {meeting.recordedVia && <p className="mb-1.5 text-[12px] text-slate-400">{tr(meeting.recordedVia === "notetaker" ? "recordedByNotetaker" : companyView ? "recordedByBrowserOther" : "recordedByBrowser")}</p>}
            {meeting.audioOnly && !meeting.driveLink && <p className="mb-2 text-[12px] text-slate-500">{tr("audioOnly")}</p>}
            {!meeting.audioOnly && meeting.videoExpiresAt && (
              <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
                <span>{tr("videoExpires").replace("{when}", fmtExpiry(meeting.videoExpiresAt))}</span>
                {allowDownload && <a href={videoDownloadUrl(meeting.video)} className="inline-flex items-center gap-1 font-medium text-indigo-600 hover:underline"><Download size={13} /> {tr("downloadVideo")}</a>}
                {meeting.driveLink && <DriveLink href={meeting.driveLink} />}
              </p>
            )}
            {meeting.driveLink && (meeting.audioOnly || !meeting.videoExpiresAt) && (
              <p className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
                <span>{tr("videoInDrive")}</span><DriveLink href={meeting.driveLink} />
              </p>
            )}
            <MeetingVideo audioOnly={meeting.audioOnly} videoRef={videoRef} src={meeting.video} coverAt={meeting.coverAt} markers={markers} turns={meeting.transcript} subtitles={meeting.subtitles} meetingId={meeting.id} shareTok={shared ? shareTok : null} coverDone={!!meeting.cover_url} coverUrl={meeting.cover_url || null} durationMin={meeting.durationMin} dubs={meeting.dubs} nameMap={fullNameMap} speakerTimeline={(meeting.coaching && meeting.coaching.speakerTimeline) || []} />
          </div>
        ) : (
          <div className="mb-5 flex aspect-video w-full items-center justify-center rounded-2xl border border-slate-200 bg-gradient-to-br from-violet-50 to-violet-50 text-center text-sm text-slate-500">
            <div className="px-6">{meeting.status && meeting.status !== "done" ? <span className="inline-flex items-center gap-2"><StatusBadge status={meeting.status} captureMode={meeting.captureMode} /> {statusSummary(meeting.status, meeting.captureMode)}</span> : <><Video size={28} className="mx-auto mb-2 text-violet-300" />{tr(meeting.videoExpired ? "videoExpired" : "recordingWillAppear")}{meeting.driveLink && <div className="mt-2"><DriveLink href={meeting.driveLink} /></div>}</>}</div>
          </div>
        )}

        <div className="mb-5 grid grid-cols-3 gap-3">
          {[
            { l: tr("readScore"), v: meeting.scores.overall, series: metricSeries("readScore", meeting), info: KPI_INFO.readScore },
            { l: tr("engagement"), v: meeting.scores.engagement, series: metricSeries("engagement", meeting), info: KPI_INFO.engagement },
            { l: tr("sentiment"), v: meeting.scores.sentiment, series: metricSeries("sentiment", meeting), info: KPI_INFO.sentiment },
          ].map((s) => {
            const has = Number.isFinite(s.v) && s.v > 0;
            const lab = tr(s.v >= 70 ? "reportScoreGood" : s.v >= 40 ? "reportScoreOkay" : s.v >= 20 ? "reportScoreFair" : "reportScoreLow");
            const col = scoreColor(s.v);
            return (
            <div key={s.l} className="group/tip relative rounded-xl border border-slate-200 bg-white px-4 py-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{s.l}</div>
              <div className="mt-1 flex items-center gap-3">
                <div className="flex shrink-0 items-end gap-1.5">
                  <span className="text-2xl font-bold leading-none" style={{ color: has ? col : "#0f172a" }}>{has ? s.v : "-"}</span>
                  {has && <span className="text-[10px] font-bold uppercase tracking-wide" style={{ color: col }}>{lab}</span>}
                </div>
                {has && <div className="min-w-0 flex-1"><Sparkline data={s.series} /></div>}
              </div>
              {kpiTip(s.info)}
            </div>
            );
          })}
        </div>

        <div className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200">
          {TABS.map((t) => (
            <button key={t.k} onClick={() => setTab(t.k)}
              className={"flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition " +
                (tab === t.k ? "border-violet-600 text-violet-700" : "border-transparent text-slate-500 hover:text-slate-700")}>
              <t.icon size={14} /> {t.label}
            </button>
          ))}
        </div>

        {tab === "notes" && (
          <div className="space-y-5">
            <Card title={tr("summary")} icon={Sparkles}
              copyText={meeting.summary} editText={meeting.summary} onSaveEdit={canEdit ? (v) => editField("summary", v) : undefined}
              right={meeting.summary ? (
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-[12px]">
                  {["standard", "short"].map((m) => <button key={m} onClick={() => setSummaryMode(m)} className={"rounded-md px-2 py-0.5 capitalize transition " + (summaryMode === m ? "bg-white font-semibold text-violet-700 shadow-sm" : "text-slate-500")}>{tr(m)}</button>)}
                </div>) : null}>
              {meeting.summary ? <p className="whitespace-pre-line text-sm leading-relaxed text-slate-600">{summaryMode === "short" ? shortSummary : meeting.summary}</p> : <p className="text-sm text-slate-400">{tr("noSummary")}</p>}
            </Card>
            {meeting.keyTakeaways?.length > 0 && (
              <Card title={tr("keyTakeaways")} icon={Lightbulb} copyText={meeting.keyTakeaways.map((k) => "- " + k).join("\n")}>
                <ul className="space-y-2">
                  {meeting.keyTakeaways.map((k, i) => (
                    <li key={i} className="flex gap-2 text-sm leading-relaxed text-slate-700"><CheckCircle2 size={16} className="mt-0.5 shrink-0 text-violet-500" />{k}</li>
                  ))}
                </ul>
              </Card>
            )}
            <Card title={tr("actionItems")} icon={ListChecks} iconColor={MARKER_STYLE.action.color}
              copyText={meeting.actionItems.map((a) => `- ${a.task}${a.owner ? " (" + a.owner + ")" : ""}${a.due ? " [" + a.due + "]" : ""}`).join("\n")}
              editText={meeting.actionItems.map((a) => a.task).join("\n")} onSaveEdit={canEdit ? (v) => editField("action_items", v) : undefined}>
              <div className="space-y-2">
                {meeting.actionItems.map((it, i) => {
                  const done = isDone(it);
                  return (
                    <div key={i} className={"flex items-center gap-3 rounded-xl border p-3 " + (done ? "border-slate-100 bg-slate-50" : "border-slate-200 bg-white")}>
                      <button onClick={() => toggleItem(i)} className="shrink-0" aria-label={done ? tr("markIncomplete") : tr("markComplete")}>
                        {done ? <CheckCircle2 size={20} className="text-emerald-500" /> : <Circle size={20} className="text-slate-300 hover:text-violet-400" />}
                      </button>
                      <div className="flex-1">
                        <div className={"text-sm " + (done ? "text-slate-400 line-through" : "text-slate-700")}>{it.task}</div>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
                          <span>{it.owner}{it.owner && it.due ? " · " : ""}{it.due}</span>
                          {it.at != null && <TimeChip t={it.t} onClick={() => seekTo(it.at)} />}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {!meeting.actionItems.length && <p className="text-sm text-slate-400">{tr("noActionItems")}</p>}
              </div>
            </Card>
            <Card title={tr("keyQuestions")} icon={Quote} iconColor={MARKER_STYLE.question.color}
              copyText={meeting.keyQuestions.join("\n")} editText={meeting.keyQuestions.join("\n")} onSaveEdit={canEdit ? (v) => editField("key_questions", v) : undefined}>
              <ul className="space-y-3">
                {(meeting.keyQA && meeting.keyQA.length ? meeting.keyQA : meeting.keyQuestions.map((q) => ({ q, a: "" }))).map((qq, i) => (
                  <li key={i} className="flex gap-2.5 text-sm">
                    {qq.at != null
                      ? <TimeChip t={qq.t} onClick={() => seekTo(qq.at)} className="mt-0.5" />
                      : <span className="mt-0.5 font-mono text-[12px] text-violet-400">{String(i + 1).padStart(2, "0")}</span>}
                    <div className="flex-1">
                      <div className="font-medium text-slate-700">{qq.q}</div>
                      {qq.a && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
                          <span><span className="font-semibold text-emerald-600">{tr("reportSuggestedAnswer")}</span> {qq.a}</span>
                          {qq.atAnswer != null && <TimeChip t={qq.ta} onClick={() => seekTo(qq.atAnswer)} />}
                        </div>
                      )}
                    </div>
                  </li>
                ))}
                {!meeting.keyQuestions.length && <p className="text-sm text-slate-400">{tr("noKeyQuestions")}</p>}
              </ul>
            </Card>
          </div>
        )}

        {tab === "transcript" && (
          meeting.transcript.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-400">{tr(meeting.status && meeting.status !== "done" ? "reportTranscriptProcessing" : "reportNoTranscript")}</div>
          ) : (
          <div>
            <div className="relative mb-4">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-300" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("reportSearchTranscript")} aria-label={tr("reportSearchTranscript")}
                className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm outline-none focus:border-violet-400" />
            </div>
            <div className="space-y-3">
              {filteredTurns.map((t, i) => {
                const ci = speakerIdx[t.speaker] ?? 0;
                const canRename = meeting.real && (!shared || role === "Editor");
                const renameSpeaker = () => {
                  const to = (window.prompt(`Rename "${t.speaker}" everywhere in this report:`, t.speaker) || "").trim();
                  if (!to || to === t.speaker) return;
                  fetch("/api/speaker-rename", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ meetingId: meeting.id, from: t.speaker, to, shareToken: shared ? shareTok : undefined }) })
                    .then((r) => r.json()).then((d) => {
                      if (!d.ok) { toast("Rename failed: " + (d.error || "")); return; }
                      const fix = (m) => ({ ...m,
                        transcript: (m.transcript || []).map((x) => (x.speaker === t.speaker ? { ...x, speaker: to } : x)),
                        participants: (m.participants || []).map((p) => (p.name === t.speaker ? { ...p, name: to, initials: to.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() } : p)),
                      });
                      if (onUpdate) onUpdate(meetings.map((m) => (m.id === meeting.id ? fix(m) : m)));
                      toast(`Renamed to ${to} ✓`);
                    }).catch(() => toast("Rename failed"));
                };
                return (
                  <div key={i} className="flex gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: SPEAKER_COLORS[ci % SPEAKER_COLORS.length] }}>{initialsOf(t.speaker)}</span>
                    <div className="flex-1 rounded-xl border border-slate-100 bg-white p-3">
                      <div className="mb-1 flex items-center gap-2">
                        {canRename
                          ? <button onClick={renameSpeaker} title="Rename this speaker everywhere" className="group/spk flex items-center gap-1 text-xs font-semibold text-slate-700 hover:text-violet-700">{t.speaker}<Pencil size={10} className="opacity-0 transition group-hover/spk:opacity-60" /></button>
                          : <span className="text-xs font-semibold text-slate-700">{t.speaker}</span>}
                        {t.at != null ? <TimeChip t={t.t} onClick={() => seekTo(t.at)} /> : (t.t && <span className="text-[10px] text-slate-300">{t.t}</span>)}
                      </div>
                      <p className="text-sm leading-relaxed text-slate-600">{t.text}</p>
                    </div>
                  </div>
                );
              })}
              {!filteredTurns.length && q && <div className="py-10 text-center text-sm text-slate-400">No lines match “{q}”.</div>}
            </div>
          </div>
          )
        )}

        {tab === "deepdive" && (
          <div className="space-y-5">
            <Card title={tr("participationTalk")} icon={Users}>
              <TalkRibbon participants={displayParts} />
              <div className="mt-4 space-y-2">
                {displayParts.map((p, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs">
                    <span className="h-3 w-3 rounded-sm" style={{ background: SPEAKER_COLORS[i % SPEAKER_COLORS.length] }} />
                    <span className="flex-1 text-slate-600">{p.name}</span>
                    <span className="text-slate-400">{p.talkPct}%</span>
                  </div>
                ))}
              </div>
            </Card>
            <Card title={tr("scores")} icon={BarChart3}>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                <ScorePill label={tr("readScore")} value={meeting.scores.overall} info={KPI_INFO.readScore} />
                <ScorePill label={tr("engagement")} value={meeting.scores.engagement} info={KPI_INFO.engagement} />
                <ScorePill label={tr("sentiment")} value={meeting.scores.sentiment} info={KPI_INFO.sentiment} />
                <ScorePill label={tr("balance")} value={meeting.scores.balance} info={KPI_INFO.balance} />
                <ScorePill label={tr("clarity")} value={meeting.scores.clarity} info={KPI_INFO.clarity} />
              </div>
            </Card>
            <Card title={tr("sentimentOverTime")} icon={Activity}>
              {meeting.sentimentTimeline.length ? (
              <ResponsiveContainer width="100%" height={170}>
                <AreaChart data={meeting.sentimentTimeline.map((v, i) => ({ i, v }))} margin={{ left: -20, right: 6, top: 6 }}>
                  <defs><linearGradient id="gScore" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#7C3AED" stopOpacity={0.35} /><stop offset="100%" stopColor="#7C3AED" stopOpacity={0} /></linearGradient></defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false} />
                  <XAxis dataKey="i" hide /><YAxis domain={[-1, 1]} tick={{ fontSize: 10, fill: "#CBD5E1" }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #E2E8F0", fontSize: 12 }} />
                  <Area type="monotone" dataKey="v" stroke="#7C3AED" strokeWidth={2.5} fill="url(#gScore)" />
                </AreaChart>
              </ResponsiveContainer>
              ) : <p className="py-8 text-center text-sm text-slate-400">{tr("notEnoughSentiment")}</p>}
            </Card>
          </div>
        )}

        {tab === "pitch" && (
          <div className="space-y-5">
            <div className="flex items-start gap-2 rounded-xl border border-violet-100 bg-violet-50/60 px-4 py-3 text-[13px] leading-snug text-violet-900">
              <Target size={16} className="mt-0.5 shrink-0 text-violet-600" />{tr("pitchIntro")}
            </div>
            {meeting.pitchAnalysis && meeting.pitchAnalysis.overall && (
              <Card title={tr("pitchOverall")} icon={Zap}>
                <p className="text-sm leading-relaxed text-slate-600">{meeting.pitchAnalysis.overall}</p>
              </Card>
            )}
            {(meeting.pitchAnalysis && Array.isArray(meeting.pitchAnalysis.speakers) && meeting.pitchAnalysis.speakers.length) ? (
              meeting.pitchAnalysis.speakers.map((sp, i) => (
                <Card key={i} title={sp.name || (tr("reportSpeaker") + " " + (i + 1))} icon={MessageSquareText}
                  right={typeof sp.score === "number" ? <span className={"rounded-full px-2.5 py-0.5 text-[12px] font-bold " + (sp.score >= 75 ? "bg-emerald-100 text-emerald-700" : sp.score >= 50 ? "bg-amber-100 text-amber-700" : "bg-rose-100 text-rose-700")}>{sp.score}/100</span> : null}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-emerald-600">{tr("pitchWhatWorked")}</div>
                      <ul className="space-y-1.5 text-sm text-slate-600">{(sp.worked || []).map((x, j) => <li key={j} className="flex gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-500" />{x}</li>)}</ul>
                    </div>
                    <div>
                      <div className="mb-1.5 text-[12px] font-semibold uppercase tracking-wide text-amber-600">{tr("pitchImprove")}</div>
                      <ul className="space-y-1.5 text-sm text-slate-600">{(sp.improve || []).map((x, j) => <li key={j} className="flex gap-2"><Circle size={15} className="mt-0.5 shrink-0 text-amber-500" />{x}</li>)}</ul>
                    </div>
                  </div>
                  {sp.sayNextTime && <div className="mt-4 rounded-xl border-l-4 border-violet-400 bg-violet-50 px-4 py-2.5"><div className="text-[11px] font-semibold uppercase tracking-wide text-violet-500">{tr("pitchNextTime")}</div><p className="mt-1 text-sm italic text-slate-700">&ldquo;{sp.sayNextTime}&rdquo;</p></div>}
                </Card>
              ))
            ) : (!(meeting.pitchAnalysis && meeting.pitchAnalysis.overall) && <p className="py-10 text-center text-sm text-slate-400">{tr("pitchNoData")}</p>)}
          </div>
        )}

        {tab === "coaching" && (
          <div className="space-y-5">
            {meeting.coaching && (meeting.coaching.strengths?.length || meeting.coaching.improvements?.length || meeting.coaching.tips?.length) && (
              <div className="grid gap-5 md:grid-cols-3">
                <Card title={tr("strengths")} icon={ThumbsUp}>
                  <ul className="space-y-1.5 text-sm text-slate-600">{(meeting.coaching.strengths || []).map((x, i) => <li key={i} className="flex gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-emerald-500" />{x}</li>)}</ul>
                </Card>
                <Card title={tr("areasToImprove")} icon={Target}>
                  <ul className="space-y-1.5 text-sm text-slate-600">{(meeting.coaching.improvements || []).map((x, i) => <li key={i} className="flex gap-2"><Circle size={15} className="mt-0.5 shrink-0 text-amber-500" />{x}</li>)}</ul>
                </Card>
                <Card title={tr("tips")} icon={Lightbulb}>
                  <ul className="space-y-1.5 text-sm text-slate-600">{(meeting.coaching.tips || []).map((x, i) => <li key={i} className="flex gap-2"><Sparkles size={15} className="mt-0.5 shrink-0 text-violet-500" />{x}</li>)}</ul>
                </Card>
              </div>
            )}
            <Card title={tr("talkingPace")} icon={Activity}>
              <div className="flex items-center gap-4">
                <span className="text-3xl font-bold text-slate-900">{avgWpm != null ? avgWpm : "-"}</span>
                <span className="text-sm text-slate-400">{tr(avgWpm != null ? "reportPaceRecommended" : "reportNoPace")}</span>
              </div>
            </Card>
            <div className="grid gap-5 md:grid-cols-2">
              <Card title={tr("clarity")} icon={Sparkles}>
                <Metric label={tr("reportFillerWords")} value={fillerPct + "%"} ok={fillerPct < 5} info={KPI_INFO.fillerWords} />
                <Metric label={tr("talkingPace")} value={avgWpm != null ? avgWpm + " " + tr("reportWordsPerMinute") : "-"} ok={avgWpm != null && avgWpm >= 130 && avgWpm <= 175} info={KPI_INFO.talkingPace} />
                <Metric label={tr("reportClarityScore")} value={meeting.scores.clarity || "-"} ok={meeting.scores.clarity >= 80} info={KPI_INFO.clarity} />
              </Card>
              <Card title={tr("impact")} icon={Target}>
                <Metric label={tr("charisma")} value={meeting.scores.charisma || "-"} ok={meeting.scores.charisma >= 80} info={KPI_INFO.charisma} />
                <Metric label={tr("sentiment")} value={meeting.scores.sentiment || "-"} ok={meeting.scores.sentiment >= 70} info={KPI_INFO.sentiment} />
                <Metric label={tr("reportQuestionsAsked")} value={questionsAsked} ok={questionsAsked > 0} info={KPI_INFO.questionsAsked} />
                <Metric label={tr("reportTalkBalance")} value={meeting.scores.balance} ok={meeting.scores.balance >= 60} info={KPI_INFO.talkBalance} />
              </Card>
            </div>
            {meeting.participants && meeting.participants.length > 0 && (
              <Card title={tr("perSpeaker")} icon={Users}>
                <div className="space-y-2">
                  {displayParts.map((p, i) => (
                    <div key={i} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-white p-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white" style={{ background: SPEAKER_COLORS[i % SPEAKER_COLORS.length] }}>{p.initials || initialsOf(p.name)}</span>
                      <div className="min-w-0 flex-1"><div className="text-sm font-semibold text-slate-700">{p.name}</div><div className="text-[11px] text-slate-400">{p.role || tr("reportParticipant")}</div></div>
                      <div className="flex gap-4 text-right text-[12px]">
                        <div><div className="font-semibold text-slate-700">{p.talkPct}%</div><div className="text-[10px] text-slate-400">{tr("reportTalk")}</div></div>
                        <div><div className="font-semibold text-slate-700">{p.wpm || "-"}</div><div className="text-[10px] text-slate-400">{tr("reportWordsPerMinute")}</div></div>
                        <div><div className="font-semibold" style={{ color: p.sentiment === "Positive" ? "#10B981" : p.sentiment === "Negative" ? "#F43F5E" : "#64748B" }}>{tr(p.sentiment === "Positive" ? "reportSentimentPositive" : p.sentiment === "Negative" ? "reportSentimentNegative" : "reportSentimentNeutral")}</div><div className="text-[10px] text-slate-400">{tr("reportTone")}</div></div>
                      </div>
                    </div>
                  ))}
                </div>
              </Card>
            )}
          </div>
        )}

        {tab === "highlights" && (
          <div className="space-y-3">
            {(meeting.highlights || []).map((h, i) => (
              <div key={"h" + i} className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
                <VideoThumb src={meeting.video} source={meeting.source} size={56} showBadge={false} at={h.at} hoverPlay={false} poster={meeting.cover_url} onClick={h.at != null ? () => seekTo(h.at) : undefined} />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <span className="rounded-md px-2 py-0.5 text-[11px] font-semibold" style={{ backgroundColor: MARKER_STYLE.highlight.color + "26", color: "#8a6d12" }}>{tr("highlightsTab")}</span>
                    {h.at != null ? <TimeChip t={h.t} onClick={() => seekTo(h.at)} /> : (h.t && <span className="font-mono text-[11px] text-slate-400">{h.t}</span>)}
                  </div>
                  <p className="mt-1 text-sm text-slate-700">{h.text}</p>
                </div>
              </div>
            ))}
            {!(meeting.highlights && meeting.highlights.length) && <p className="text-sm text-slate-400">{tr("reportNoHighlights")}</p>}
          </div>
        )}

        {tab === "chapters" && (
          <Card title={tr("chaptersTopics")} icon={ListChecks} iconColor={MARKER_STYLE.chapter.color} right={
            (meeting.chapters && meeting.chapters.some((c) => c.summary)) ? (
              <button onClick={() => setShowDesc((v) => !v)} className="flex items-center gap-2 text-[12px] font-medium text-slate-500">
                {tr("reportDescriptions")}
                <span className={"relative h-4 w-7 rounded-full transition " + (showDesc ? "bg-emerald-500" : "bg-slate-300")}>
                  <span className={"absolute top-0.5 h-3 w-3 rounded-full bg-white transition-all " + (showDesc ? "left-3.5" : "left-0.5")} />
                </span>
              </button>
            ) : null
          }>
            {meeting.chapters && meeting.chapters.length ? (
              <div className="space-y-4">
                {meeting.chapters.map((c, i) => (
                  <div key={i}>
                    <div className="flex items-center gap-2">
                      {c.at != null ? <TimeChip t={c.t} onClick={() => seekTo(c.at)} /> : <span className="font-mono text-[12px] text-violet-500">{String(i + 1).padStart(2, "0")}</span>}
                      <span className="text-[15px] font-semibold text-slate-800">{c.title}</span>
                    </div>
                    {showDesc && c.summary && <p className="mt-1.5 text-[13px] leading-relaxed text-slate-600">{c.summary}</p>}
                    {c.points && c.points.length > 0 && (
                      <ul className="mt-2 space-y-1.5 pl-1">
                        {c.points.map((p, j) => (
                          <li key={j} className="flex gap-2 text-[13px] text-slate-600"><span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-400" />{p}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            ) : meeting.topics && meeting.topics.length ? (
              <div className="flex flex-wrap gap-2">
                {meeting.topics.map((t, i) => (<span key={i} className="rounded-full bg-violet-50 px-3 py-1 text-xs font-medium text-violet-700">{t}</span>))}
              </div>
            ) : <p className="text-sm text-slate-400">{tr("reportNoChapters")}</p>}
          </Card>
        )}
      </div>
      </div>
      {!shared && <AskPanel meeting={meeting} shared={shared} shareTok={shareTok} savedDeck={saved.deck} />}
      {docData && <DocModal canDownload={allowDownload} loading={docData.loading} doc={docData.doc} meta={docData.meta} onClose={() => setDocData(null)} onRegenerate={() => genDoc(true)} regenerating={docBusy} />}
      {fupData && <FollowupModal data={fupData} meetingId={meeting.id} onClose={() => setFupData(null)} />}
    </div>
  );
}

function Metric({ label, value, ok, info }) {
  const num = Number(value);
  const col = (Number.isFinite(num) && num > 0) ? scoreColor(num) : (ok ? "#16A34A" : "#D97706");
  return (
    <div className="group/tip relative flex items-center justify-between border-b border-slate-100 py-2 last:border-0">
      <span className="text-sm text-slate-600">{label}</span>
      <span className="flex items-center gap-1.5 text-sm font-semibold" style={{ color: col }}>
        {value} {ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
      </span>
      {kpiTip(info)}
    </div>
  );
}

function Card({ title, icon: Icon, children, right, copyText, editText, onSaveEdit, iconColor }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState("");
  const copy = () => { try { navigator.clipboard.writeText(copyText || ""); toast(tr("copied")); } catch (e) {} };
  const start = () => { setVal(editText || ""); setEditing(true); };
  const save = () => { if (onSaveEdit) onSaveEdit(val); setEditing(false); };
  return (
    <div className="group rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        {Icon && <Icon size={15} className={iconColor ? "" : "text-violet-500"} style={iconColor ? { color: iconColor } : undefined} />}
        <h3 className="text-sm font-bold text-slate-900">{title}</h3>
        {!editing && (copyText != null || onSaveEdit) && (
          <div className="flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
            {copyText != null && <button onClick={copy} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-medium text-slate-500 hover:bg-slate-100"><Copy size={12} /> {tr("copy")}</button>}
            {onSaveEdit && <button onClick={start} className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-medium text-slate-500 hover:bg-slate-100"><Pencil size={12} /> {tr("editLabel")}</button>}
          </div>
        )}
        {right && <div className="ml-auto">{right}</div>}
      </div>
      {editing ? (
        <div>
          <textarea value={val} onChange={(e) => setVal(e.target.value)} autoFocus rows={Math.min(16, Math.max(3, val.split("\n").length + 1))}
            className="w-full rounded-lg border border-slate-200 p-2.5 text-sm leading-relaxed text-slate-700 outline-none focus:border-violet-400" />
          <div className="mt-2 flex gap-2">
            <button onClick={save} className="rounded-lg bg-violet-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-violet-500">{tr("save")}</button>
            <button onClick={() => setEditing(false)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-[13px] font-medium text-slate-600 hover:bg-slate-50">{tr("cancel")}</button>
          </div>
          {onSaveEdit && <p className="mt-1.5 text-[11px] text-slate-400">One item per line.</p>}
        </div>
      ) : children}
    </div>
  );
}

/* ============================ ASK OCTO (chat) ===================== */
function RecentSearches({ groups, onPick }) {
  return (
    <aside className="hidden w-72 shrink-0 flex-col border-l border-slate-200 bg-white xl:flex">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-3.5">
        <ClipboardList size={16} className="text-violet-500" />
        <h2 className="text-sm font-bold text-slate-800">Recent Searches</h2>
      </div>
      <div className="flex-1 overflow-y-auto">
        {groups.map((g) => (
          <div key={g.bucket}>
            <div className="bg-slate-50 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{g.bucket}</div>
            {g.items.map((qq, i) => (
              <button key={i} onClick={() => onPick(qq)} className="block w-full truncate px-4 py-2.5 text-left text-[13px] text-slate-600 transition hover:bg-violet-50/50">{qq}</button>
            ))}
          </div>
        ))}
      </div>
      <button onClick={() => toast("Search history - coming soon")} className="flex items-center justify-center gap-2 border-t border-slate-200 py-3 text-[13px] font-semibold text-violet-600 hover:bg-violet-50/50"><Clock size={14} /> All Search History</button>
    </aside>
  );
}

function ChatView({ meetings, onOpen, seed }) {
  const [msgs, setMsgs] = useState([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState(SEED_RECENT);
  const endRef = useRef(null);
  const sentSeed = useRef(false);
  const started = msgs.length > 0;
  // O(1) id -> meeting lookup for citation chips, so we don't linear-scan the whole corpus
  // for every ref on every render as the answer streams in.
  const meetingById = useMemo(() => { const map = new Map(); (meetings || []).forEach((x) => map.set(x.id, x)); return map; }, [meetings]);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs, busy]);

  const addRecent = (qstr) => setRecent((r) => {
    const copy = r.map((g) => ({ ...g, items: [...g.items] }));
    let lw = copy.find((g) => g.bucket === "LAST WEEK");
    if (!lw) { lw = { bucket: "LAST WEEK", items: [] }; copy.unshift(lw); }
    lw.items = [qstr, ...lw.items.filter((x) => x !== qstr)].slice(0, 8);
    return copy;
  });

  const send = async (textArg) => {
    const question = (textArg ?? input).trim();
    if (!question || busy) return;
    setInput(""); addRecent(question);
    const history = [...msgs, { role: "user", text: question }];
    // Show the user message + an empty assistant bubble we stream into.
    setMsgs([...history, { role: "assistant", text: "", refs: [] }]);
    setBusy(true);
    try {
      const apiMsgs = history.filter((m) => m.role === "user" || m.role === "assistant").slice(-8).map((m) => ({ role: m.role, content: m.text }));
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, messages: apiMsgs }) });
      if (!res.ok || !res.body) {
        let msg = "I couldn't reach the analysis engine. Make sure you're signed in, then try again.";
        try { const j = await res.json(); if (j && j.error === "not authenticated") msg = "Please sign in to ask across your meetings."; } catch (e) {}
        setMsgs((p) => { const c = [...p]; c[c.length - 1] = { role: "assistant", text: msg, refs: [] }; return c; });
        return;
      }
      // Stream the answer; a trailing <<<OCTO_REFS>>>[ids] line carries cited meeting ids.
      const reader = res.body.getReader(); const dec = new TextDecoder();
      const MARK = "<<<OCTO_REFS>>>"; let acc = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += dec.decode(value, { stream: true });
        let text = acc, refs = [];
        const i = acc.indexOf(MARK);
        if (i >= 0) { text = acc.slice(0, i).replace(/\n+$/, ""); try { refs = JSON.parse(acc.slice(i + MARK.length)); } catch (e) {} }
        setMsgs((p) => { const c = [...p]; c[c.length - 1] = { role: "assistant", text, refs: Array.isArray(refs) ? refs : [] }; return c; });
      }
    } catch (e) {
      setMsgs((p) => { const c = [...p]; c[c.length - 1] = { role: "assistant", text: "I couldn't reach the analysis engine. Please try again.", refs: [] }; return c; });
    } finally { setBusy(false); }
  };

  useEffect(() => { if (seed && !sentSeed.current) { sentSeed.current = true; send(seed); } /* eslint-disable-next-line */ }, [seed]);

  const suggestions = [
    "What are the major takeaways from last week's meetings?",
    "What is my team working on right now?",
    "What are my next steps across recent meetings?",
    "What tasks are currently at risk or overdue?",
  ];

  return (
    <div className="flex flex-1 overflow-hidden">
      <div className="flex flex-1 flex-col overflow-hidden">
        <div className="flex items-center gap-2 border-b border-slate-200 bg-white px-6 py-3.5">
          <ChevronLeft size={18} className="text-slate-400" />
          <Sparkles size={16} className="text-violet-500" />
          <h1 className="text-lg font-bold text-slate-900">Ask Octo</h1>
        </div>

        {!started ? (
          <div className="flex flex-1 flex-col items-center overflow-y-auto px-6 py-10">
            <div className="mt-8 w-full max-w-3xl">
              <h2 className="mb-7 text-center text-3xl font-bold text-slate-900">What can I help you discover?</h2>
              <form onSubmit={(e) => { e.preventDefault(); send(); }}
                className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white shadow-sm px-3 py-2.5 shadow-sm focus-within:border-violet-400">
                <button type="button" className="flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1.5 text-slate-400"><Globe size={16} /><ChevronDown size={13} /></button>
                <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask Octo anything..." className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-slate-400" />
                <button type="submit" disabled={!input.trim()} className="flex h-9 w-9 items-center justify-center rounded-lg bg-violet-600 text-white transition hover:bg-violet-500 disabled:opacity-40"><Send size={16} /></button>
              </form>
              <div className="mt-5 flex flex-wrap justify-center gap-3">
                {suggestions.map((s) => (
                  <button key={s} onClick={() => send(s)} className="flex items-center gap-2 rounded-xl bg-violet-50/70 px-4 py-2.5 text-sm text-violet-700 transition hover:bg-violet-100">
                    <Sparkles size={14} className="text-violet-400" /> {s}
                  </button>
                ))}
              </div>
              <div className="mt-12 text-center">
                <div className="mb-1 text-xs font-bold text-slate-500">Your sources</div>
                <div className="mb-2.5 text-[11px] text-slate-400">{(() => { const rc = meetings.filter((m) => m.real).length; return rc ? `Searching ${meetings.length} meetings · ${rc} from your account` : `Searching ${meetings.length} meetings`; })()}</div>
                <div className="flex items-center justify-center gap-2">
                  <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white shadow-sm"><Calendar size={18} className="text-sky-500" /></div>
                  <div className="h-10 w-10 rounded-lg border border-dashed border-slate-200 bg-white" />
                  <div className="h-10 w-10 rounded-lg border border-dashed border-slate-200 bg-white" />
                  <button onClick={() => toast("Add a source - coming soon")} className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400 transition hover:bg-slate-50"><Plus size={18} /></button>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {msgs.map((m, i) => (
                <div key={i} className={"flex " + (m.role === "user" ? "justify-end" : "justify-start")}>
                  <div className={"max-w-[85%] rounded-2xl px-4 py-3 text-sm leading-relaxed " + (m.role === "user" ? "bg-violet-600 text-white" : "border border-slate-200 bg-white text-slate-700 shadow-sm")}>
                    <div className="whitespace-pre-wrap">{m.text}</div>
                    {m.refs && m.refs.length > 0 && (
                      <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
                        {m.refs.map((id) => { const mt = meetingById.get(id); return mt ? (
                          <button key={id} onClick={() => onOpen(id)} className="flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100"><FileText size={11} /> {mt.title}</button>
                        ) : null; })}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              {busy && <div className="flex justify-start"><div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-400 shadow-sm"><Loader2 size={14} className="animate-spin text-violet-500" /> Reading your meetings…</div></div>}
              <div ref={endRef} />
            </div>
            <div className="border-t border-slate-200 bg-white px-6 py-3">
              <div className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
                <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={1}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
                  placeholder="Ask Octo anything…" className="max-h-32 flex-1 resize-none bg-transparent px-2 py-1.5 text-sm outline-none" />
                <button onClick={() => send()} disabled={busy || !input.trim()} className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-600 text-white transition disabled:opacity-40"><Send size={16} /></button>
              </div>
            </div>
          </>
        )}
      </div>
      <RecentSearches groups={recent} onPick={(qq) => send(qq)} />
    </div>
  );
}

/* ============================ UPLOAD ============================== */
const EXAMPLE_TRANSCRIPT =
`[00:09] Nicolas Benech: Thanks for joining. What's the biggest manual task slowing your team down right now?
[00:24] Jordan Vela: Honestly, support ticket triage. Every email comes in raw and someone has to read it, tag it, and route it.
[00:48] Nicolas Benech: That's a perfect candidate. We can have AI classify each ticket, set priority, and auto-route - humans only touch the edge cases.
[01:25] Nicolas Benech: We'd train on your historical tickets and start in suggest-only mode until trust is high, then flip to auto.
[02:05] Jordan Vela: I like the phased approach. I'll export a month of tickets by Friday. Let's get a proposal moving.`;

function UploadModal({ onClose, onSave, onUploaded }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [notify, setNotify] = useState(true);
  const [fileName, setFileName] = useState("");
  const [transcript, setTranscript] = useState("");
  const [mediaFile, setMediaFile] = useState(null); // an audio/video file to transcribe via AssemblyAI
  const [showPaste, setShowPaste] = useState(false);
  const [drag, setDrag] = useState(false);
  const inputRef = useRef(null);

  const handleFiles = async (files) => {
    const f = files && files[0];
    if (!f) return;
    setFileName(f.name); setErr(""); setMediaFile(null);
    const isText = /\.(txt|vtt|srt|md|json)$/i.test(f.name) || (f.type && f.type.startsWith("text"));
    if (isText) {
      try { setTranscript(await f.text()); } catch { setErr("Couldn't read that file."); }
    } else {
      // Real audio/video: transcribed by the media pipeline (AssemblyAI). Ready to upload.
      setTranscript(""); setMediaFile(f); setShowPaste(false);
      if (f.size > 115 * 1024 * 1024) setErr("This file is " + Math.round(f.size / 1048576) + " MB. Uploads up to ~115 MB are supported for now - for a long video, upload just its audio track (.m4a).");
    }
  };

  // Transcribe an uploaded audio/video file: mint an upload pass, POST the bytes straight to the
  // orchestrator (which hands them to AssemblyAI), then let the report appear as it finishes.
  const uploadMedia = async () => {
    if (!mediaFile) return;
    if (mediaFile.size > 115 * 1024 * 1024) { setErr("This file is too large (limit ~115 MB). Upload the audio track (.m4a) of a long recording instead."); return; }
    setBusy(true); setErr("");
    try {
      const title = (mediaFile.name || "Uploaded recording").replace(/\.[^.]+$/, "");
      const fin = await fetch("/api/media/finish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, source: "Upload" }) });
      const fd = await fin.json().catch(() => ({}));
      if (!fin.ok || !fd.uploadUrl || !fd.pass) { setErr(fd.error === "orchestrator not configured" ? "Upload transcription is not configured on this deployment." : "Couldn't start the upload - try again."); setBusy(false); return; }
      const up = await fetch(fd.uploadUrl, { method: "POST", headers: { "x-octomeet-meeting": fd.meetingId, "x-octomeet-pass": fd.pass, "content-type": "application/octet-stream" }, body: mediaFile });
      if (!up.ok) { setErr("Upload failed (the file may exceed the ~115 MB limit). Try the audio track instead."); setBusy(false); return; }
      if (onUploaded) onUploaded(fd.meetingId);
    } catch (e) { setErr("Network error during upload - try again."); setBusy(false); }
  };

  const generate = async () => {
    if (!transcript.trim()) {
      setShowPaste(true);
      setErr("Drop a transcript file or paste the transcript below to generate a report.");
      return;
    }
    setBusy(true); setErr("");
    try {
      const sys = "You are a meeting-intelligence analyst. Read the transcript and return ONLY a JSON object (no markdown) with this shape:\n" +
        `{"summary": string - a THOROUGH multi-paragraph recap (3-5 full paragraphs, ~250-450 words, blank line between paragraphs, never one paragraph) in the meeting's language for someone who missed it: FIRST paragraph = context, purpose and the headline outcome; MIDDLE paragraphs = one per major theme with the WHY behind each and where it landed; FINAL paragraph = decisions and commitments (with owners) and what stays open; complement, never repeat, the topics/actionItems/nextSteps; stay specific and neutral with real names, numbers and decisions, no invented facts, "topics": string[] (max 5), "keyQuestions": string[] (max 4), "actionItems": [{"owner": string, "task": string, "due": string}] (max 6), "nextSteps": string[] (max 3), "participants": [{"name": string, "role": string, "talkPct": integer, "sentiment": "Positive"|"Neutral"|"Negative"}], "scores": {"overall": int, "engagement": int, "sentiment": int, "balance": int, "clarity": int} (0-100), "sentimentLabel": "Positive"|"Neutral"|"Negative", "sentimentTimeline": number[] (8 values -1..1)}.\n` +
        "Infer speaker names from the transcript. Keep strings short. Never use em dashes or en dashes (the — or – characters) in any value, only a normal hyphen (-).";
      const baseTitle = (fileName || "Uploaded meeting").replace(/\.[^.]+$/, "");
      const out = await callClaude([{ role: "user", content: "Title: " + baseTitle + "\n\nTranscript:\n" + transcript }], sys);
      const parsed = extractJSON(out);
      const turns = parseTranscript(transcript);
      const meeting = mk({
        // uploaded: keeps this local meeting visible for signed-in users (allMeetings filter).
        id: "m" + Date.now(), title: baseTitle, date: REF_TODAY, source: "Upload", folder: "Meetings", uploaded: true,
        timeStart: "-", timeEnd: "-", owner: "NB", readScore: parsed.scores?.overall ?? 80,
        video: VIDEOS[(baseTitle.length) % VIDEOS.length],
        participantsCount: (parsed.participants || []).length || 2,
        summary: parsed.summary || "", topics: parsed.topics || [], keyQuestions: parsed.keyQuestions || [],
        actionItems: (parsed.actionItems || []).map((a) => ({ ...a, done: false })), nextSteps: parsed.nextSteps || [],
        participants: parsed.participants || [], scores: parsed.scores || { overall: 75, engagement: 75, sentiment: 75, balance: 75, clarity: 75 },
        sentimentLabel: parsed.sentimentLabel || "Neutral", sentimentTimeline: parsed.sentimentTimeline || [0, 0, 0, 0, 0, 0, 0, 0],
        transcript: turns,
      });
      onSave(meeting);
    } catch (e) { setErr("Couldn't analyze that transcript. Check ANTHROPIC_API_KEY and try again."); }
    finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-start justify-between">
          <h2 className="text-xl font-bold text-slate-900">Upload files</h2>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"><X size={20} /></button>
        </div>
        <div className="mb-4 text-sm text-slate-500">Upload an <b className="text-slate-700">audio or video recording</b> to transcribe and analyze it (up to ~115 MB), or drop a <b className="text-slate-700">transcript</b> file to skip transcription. You get the full report; playback of uploaded files is coming next.</div>

        <input ref={inputRef} type="file" accept=".txt,.vtt,.srt,.md,.json,audio/*,video/*" className="hidden" onChange={(e) => handleFiles(e.target.files)} />
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); handleFiles(e.dataTransfer.files); }}
          onClick={() => inputRef.current && inputRef.current.click()}
          className={"flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-10 text-center transition " + (drag ? "border-violet-400 bg-violet-50" : "border-slate-200 bg-slate-50 hover:border-violet-300")}>
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-white shadow-sm"><Upload size={20} className="text-violet-500" /></div>
          {fileName ? (
            <div className="text-sm font-semibold text-slate-700">{fileName}{transcript ? " ✓" : ""}</div>
          ) : (
            <div className="text-[15px] text-slate-600">Drop a file here, or <span className="font-semibold text-violet-600">browse files</span></div>
          )}
          <div className="mt-1 text-[12px] text-slate-400">MP4, M4A, MP3 or WAV up to ~115 MB - or a transcript (.txt/.vtt/.srt)</div>
        </div>

        {showPaste && (
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-[10px] uppercase tracking-wider text-slate-400">Or paste a transcript</label>
              <button onClick={() => { setTranscript(EXAMPLE_TRANSCRIPT); setFileName(fileName || "Pasted transcript"); }} className="text-[11px] font-medium text-violet-600 hover:text-violet-800">Load example</button>
            </div>
            <textarea value={transcript} onChange={(e) => setTranscript(e.target.value)} rows={5} placeholder={"[00:12] Name: what they said\n[00:30] Other Name: their reply"} className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3 py-2.5 font-mono text-xs leading-relaxed outline-none focus:border-violet-400" />
          </div>
        )}
        {!showPaste && (
          <button onClick={() => setShowPaste(true)} className="mt-2 text-[12px] font-medium text-violet-600 hover:text-violet-800">…or paste a transcript instead</button>
        )}

        {err && <div className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2.5 text-[13px] text-amber-800"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> {err}</div>}

        <label className="mt-4 flex items-center gap-2.5 text-sm text-slate-600">
          <button type="button" onClick={() => setNotify((v) => !v)} className={"flex h-5 w-5 items-center justify-center rounded border transition " + (notify ? "border-violet-600 bg-violet-600 text-white" : "border-slate-300 bg-white")}>{notify && <Check size={13} />}</button>
          Notify me by email when my reports are ready
        </label>

        <div className="mt-5 flex items-center justify-end gap-3">
          <button onClick={onClose} className="text-sm font-semibold text-violet-600 hover:text-violet-800">Cancel</button>
          <button onClick={mediaFile ? uploadMedia : generate} disabled={busy} className="flex items-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-violet-500 disabled:opacity-50">
            {busy ? <><Loader2 size={15} className="animate-spin" /> {mediaFile ? "Uploading…" : "Generating…"}</> : (mediaFile ? "Transcribe & analyze" : "Generate report")}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ============================ styles ============================== */
function StyleInject() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
      .rai-body, .rai-body * { font-family: 'Inter', ui-sans-serif, system-ui, sans-serif; }
      .rai-sidebar { background: #161531; }
      *::-webkit-scrollbar { width: 8px; height: 8px; }
      *::-webkit-scrollbar-thumb { background: #CBD5E1; border-radius: 8px; }
      *::-webkit-scrollbar-track { background: transparent; }
      /* Sidebar: no scrollbars at all (the light global bar looked ugly on the dark nav and made
         the expand look janky). Scroll still works; the bar is just hidden. */
      .rai-sidebar, .rai-sidebar * { scrollbar-width: none; -ms-overflow-style: none; }
      .rai-sidebar::-webkit-scrollbar, .rai-sidebar *::-webkit-scrollbar { width: 0; height: 0; display: none; }
      .no-scrollbar { scrollbar-width: none; -ms-overflow-style: none; }
      .no-scrollbar::-webkit-scrollbar { width: 0; height: 0; display: none; }
    `}</style>
  );
}
