// apps/web/lib/i18n.ts

/** A language the UI is fully translated into. Only these reach `t()`. */
export type Lang = "en" | "th";

/** Flags drawn by `Flag.tsx`. Optional per language: a language with no
 *  fitting flag simply goes without. */
export type FlagId = "us-gb" | "th" | "jp" | "cn";

export type LanguageOption =
  | { code: Lang; native: string; flag?: FlagId; ready: true }
  // Listed in the picker but not selectable yet, so visitors can see what
  // is coming. Typed apart so `t()` can never receive one of these codes.
  | { code: string; native: string; flag?: FlagId; ready: false };

// Each language in its own script, so a reader finds theirs at a glance
// whatever the page's current language is.
export const LANGUAGES: LanguageOption[] = [
  { code: "en", native: "English", flag: "us-gb", ready: true },
  { code: "th", native: "ไทย", flag: "th", ready: true },
  { code: "ja", native: "日本語", flag: "jp", ready: false },
  // Mainland China. Traditional Chinese (Taiwan) would be its own entry.
  { code: "zh", native: "中文", flag: "cn", ready: false },
];

/** First of the browser's preferred languages the UI supports, else English. */
export function detectLang(preferences: readonly string[]): Lang {
  for (const pref of preferences) {
    const base = pref.toLowerCase().split("-")[0];
    if (base === "th" || base === "en") return base;
  }
  return "en";
}

export const DICTIONARY: Record<string, Record<Lang, string>> = {
  search_placeholder: { th: "ค้นหาสถานี...", en: "Search stations..." },
  report_error: { th: "แจ้งข้อผิดพลาด", en: "Report an error" },
  last_verified: { th: "ตรวจสอบล่าสุด", en: "Last verified" },
  download_dataset: { th: "ดาวน์โหลดชุดข้อมูล", en: "Download dataset" },
  theme_to_dark: { th: "โหมดมืด", en: "Dark map" },
  theme_to_light: { th: "โหมดสว่าง", en: "Light map" },
  station_labels: { th: "ป้ายสถานี", en: "Station labels" },
  route_animation: { th: "แอนิเมชันเส้นทาง", en: "Route animation" },
  route_anim_label: { th: "แอนิเมชัน", en: "Animation" },
  route_anim_linear: { th: "เส้นตรง", en: "Linear" },
  // A proper name: the algorithm the planner runs, not translated.
  route_anim_dijkstra: { th: "Dijkstra", en: "Dijkstra" },
  nearest_station: { th: "สถานีใกล้สุด", en: "Nearest" },
  geolocate_denied: {
    th: "ไม่ได้รับอนุญาตให้เข้าถึงตำแหน่ง",
    en: "Location permission denied",
  },
  geolocate_unavailable: {
    th: "ไม่สามารถระบุตำแหน่งได้",
    en: "Location unavailable",
  },
  geolocate_timeout: {
    th: "ระบุตำแหน่งไม่ทันเวลา",
    en: "Location request timed out",
  },
  search_where: { th: "ไปสถานีไหน?", en: "Which station?" },
  no_results: { th: "ไม่พบสถานี", en: "No stations found" },
  lines: { th: "สายรถไฟ", en: "Lines" },
  show_all: { th: "แสดงทั้งหมด", en: "Show all" },
  hide_all: { th: "ซ่อนทั้งหมด", en: "Hide all" },
  show: { th: "แสดง", en: "Show" },
  hide: { th: "ซ่อน", en: "Hide" },
  show_group: { th: "แสดงสาย{group}ทั้งหมด", en: "Show all {group} lines" },
  hide_group: { th: "ซ่อนสาย{group}ทั้งหมด", en: "Hide all {group} lines" },
  lines_hint: {
    th: "แตะสายเพื่อแสดงหรือซ่อนบนแผนที่",
    en: "Tap a line to show or hide it on the map.",
  },
  lines_shown: {
    th: "แสดง {shown}/{total}",
    en: "{shown} of {total} shown",
  },
  group_bts: { th: "รถไฟฟ้าบีทีเอส", en: "BTS Skytrain" },
  group_mrt: { th: "รถไฟฟ้ามหานคร (MRT)", en: "MRT" },
  group_srt: { th: "รถไฟชานเมือง (SRT)", en: "SRT & Airport Rail Link" },
  time_travel: { th: "ย้อนเวลา", en: "Time travel" },
  today: { th: "วันนี้", en: "Today" },
  back_to_today: { th: "กลับมาปัจจุบัน", en: "Back to today" },
  network_as_of: { th: "สิ้นปี", en: "Network at year end" },
  map_settings: { th: "แผนที่", en: "Map" },
  appearance: { th: "ธีม", en: "Appearance" },
  light: { th: "สว่าง", en: "Light" },
  dark: { th: "มืด", en: "Dark" },
  ring_color: { th: "สีวงสถานีที่เลือก", en: "Selection ring" },
  for_dark_map: { th: "สำหรับแผนที่มืด", en: "For the dark map" },
  for_light_map: { th: "สำหรับแผนที่สว่าง", en: "For the light map" },
  structure: { th: "โครงสร้าง", en: "Structure" },
  accessible: { th: "รองรับผู้พิการ", en: "Accessible" },
  opened: { th: "เปิดให้บริการ", en: "Opened" },
  not_yet_opened: { th: "ยังไม่เปิด", en: "Not yet opened" },
  details: { th: "รายละเอียด", en: "Details" },
  share: { th: "แชร์", en: "Share" },
  copied: { th: "คัดลอกแล้ว", en: "Link copied" },
  locate_me: { th: "ตำแหน่งของฉัน", en: "Show my location" },
  locate_stop: { th: "หยุดติดตามตำแหน่ง", en: "Stop following my location" },
  view_3d: { th: "มุมมอง 3 มิติ", en: "Tilt to 3D view" },
  view_2d: { th: "มุมมอง 2 มิติ", en: "Flatten to 2D view" },
  reset_north: { th: "หันทิศเหนือขึ้น", en: "Point north up" },
  more_controls: { th: "ควบคุมกล้องเพิ่มเติม", en: "More camera controls" },
  tilt: { th: "มุมเอียงแผนที่", en: "Map tilt" },
  tilt_up: { th: "เอียงแผนที่เพิ่ม", en: "Tilt up" },
  tilt_down: { th: "เอียงแผนที่ลด", en: "Tilt down" },
  reset_view: { th: "กลับสู่มุมมองเริ่มต้น", en: "Reset view" },
  zoom_in: { th: "ซูมเข้า", en: "Zoom in" },
  zoom_out: { th: "ซูมออก", en: "Zoom out" },
  language: { th: "ภาษา", en: "Language" },
  coming_soon: { th: "เร็วๆ นี้", en: "Coming soon" },
  map_controls: { th: "ควบคุมแผนที่", en: "Map controls" },
  map_panel: { th: "แผงแผนที่", en: "Map panel" },
  expand_panel: { th: "ขยายแผง", en: "Expand panel" },
  collapse_panel: { th: "ย่อแผง", en: "Collapse panel" },
  project: { th: "โครงการ", en: "Project" },
  close: { th: "ปิด", en: "Close" },
  clear_search: { th: "ล้างคำค้นหา", en: "Clear search" },
  search_results: { th: "ผลการค้นหา", en: "Search results" },
  yes: { th: "ใช่", en: "Yes" },
  no: { th: "ไม่", en: "No" },
  unknown: { th: "ไม่ทราบ", en: "Unknown" },
  status_operational: { th: "เปิดให้บริการ", en: "Operational" },
  status_trial: { th: "ทดลองเดินรถ", en: "Trial service" },
  status_under_construction: { th: "กำลังก่อสร้าง", en: "Under construction" },
  status_approved: { th: "อนุมัติแล้ว", en: "Approved" },
  status_planned: { th: "อยู่ในแผน", en: "Planned" },
  status_proposed: { th: "ข้อเสนอ", en: "Proposed" },
  status_suspended: { th: "หยุดให้บริการชั่วคราว", en: "Suspended" },
  status_cancelled: { th: "ยกเลิก", en: "Cancelled" },
  structure_elevated: { th: "ยกระดับ", en: "Elevated" },
  structure_underground: { th: "ใต้ดิน", en: "Underground" },
  structure_at_grade: { th: "ระดับดิน", en: "At grade" },
  visits_total: { th: "เข้าชมทั้งหมด {n} ครั้ง", en: "{n} views" },
  visits_today: { th: "วันนี้ {n}", en: "{n} today" },
  // Static: the day the stats project started counting. Edit by hand if the
  // table is ever reset. Thai uses the Buddhist year, as Thai readers expect.
  visits_since: {
    th: "เริ่มนับตั้งแต่ 18 ต.ค. 2569",
    en: "Counting since 18 Oct 2026",
  },
  visits_dev: {
    th: "โหมดพัฒนา: ไม่นับยอดเข้าชม",
    en: "Development mode: views not counted",
  },
  beta: { th: "เบต้า", en: "Beta" },
  data_verified: {
    th: "ข้อมูลตรวจสอบล่าสุด {date}",
    en: "Data verified {date}",
  },
  build_commit: { th: "บิลด์ {commit}", en: "Build {commit}" },
  brand_fold: { th: "ย่อเหลือไอคอน", en: "Show icon only" },
  brand_unfold: { th: "แสดงชื่อ", en: "Show name" },
  route_from_here: { th: "เริ่มจากที่นี่", en: "Route from here" },
  route_panel: { th: "เส้นทาง", en: "Route" },
  route_to_here: { th: "ไปที่นี่", en: "Route to here" },
  route_mode_stops: { th: "ผ่านสถานีน้อยสุด", en: "Fewest stops" },
  route_mode_interchanges: { th: "เปลี่ยนสายน้อยสุด", en: "Fewest changes" },
  route_from_label: { th: "ต้นทาง", en: "From" },
  route_to_label: { th: "ปลายทาง", en: "To" },
  // The summary is assembled from count phrases so English can say
  // "1 stop" / "1 change"; Thai has no plural, so its _one is identical.
  route_summary: { th: "{stops} · {changes}", en: "{stops} · {changes}" },
  route_stops_n: { th: "{n} สถานี", en: "{n} stops" },
  route_stops_one: { th: "{n} สถานี", en: "{n} stop" },
  route_changes_n: { th: "เปลี่ยนสาย {n} ครั้ง", en: "{n} changes" },
  route_changes_one: { th: "เปลี่ยนสาย {n} ครั้ง", en: "{n} change" },
  route_change_at: { th: "เปลี่ยนสายที่ {station}", en: "Change at {station}" },
  route_ride: {
    th: "นั่ง {line} {stops} สถานี",
    en: "Ride {line} for {stops} stops",
  },
  route_ride_one: {
    th: "นั่ง {line} {stops} สถานี",
    en: "Ride {line} for {stops} stop",
  },
  route_swap: { th: "สลับต้นทางปลายทาง", en: "Swap" },
  route_clear: { th: "ล้างเส้นทาง", en: "Clear route" },
  route_pick_hint: {
    th: "แตะสถานีบนแผนที่ หรือค้นหา",
    en: "Tap a station on the map, or search",
  },
  route_eta: { th: "ประมาณ {n} นาที", en: "approx. {n} min" },
  route_eta_estimated: {
    th: "บางช่วงประมาณจากความเร็วเฉลี่ย",
    en: "Partly estimated from average speeds",
  },
  route_leg_time: { th: "~{n} นาที", en: "~{n} min" },
  route_leg_timetable: { th: "จากตารางเวลา", en: "From timetable" },
  route_leg_timetable_reverse: {
    th: "จากตารางเวลา (ทิศทางตรงข้าม)",
    en: "From timetable (opposite direction)",
  },
  route_leg_line_speed: {
    th: "ประมาณจากความเร็วเฉลี่ยของสายนี้ ({speed} กม./ชม.)",
    en: "Estimated from this line's average speed ({speed} km/h)",
  },
  route_leg_stated_speed: {
    th: "ประมาณจากเวลาต้นถึงปลายสายที่ระบุไว้ ({speed} กม./ชม.)",
    en: "Estimated from the line's stated end-to-end time ({speed} km/h)",
  },
  route_leg_network_speed: {
    th: "ไม่มีข้อมูลสายนี้ · ประมาณจากความเร็วเฉลี่ยของสายที่มีข้อมูล ({speed} กม./ชม.)",
    en: "No data for this line · estimated from the average speed of timed lines ({speed} km/h)",
  },
  route_change_assumed: {
    th: "เผื่อเวลาเดินและรอ (ค่าสมมติ)",
    en: "Assumed walk and wait",
  },
  route_eta_timetable: {
    th: "ตามตารางเดินรถ",
    en: "From the published timetable",
  },
  whats_new_title: { th: "มีอะไรใหม่", en: "What's new" },
  whats_new_route: {
    th: "หาเส้นทาง จากสถานีไปสถานี",
    en: "Routes between stations",
  },
  whats_new_route_body: {
    th: "แตะ ต้นทาง ที่สถานีหนึ่ง แล้วเลือกปลายทางบนแผนที่หรือค้นหา",
    en: "Tap From on one station, then pick the destination on the map or by search",
  },
  whats_new_modes: {
    th: "ผ่านสถานีน้อยสุด หรือเปลี่ยนสายน้อยสุด",
    en: "Fewest stops or fewest changes",
  },
  whats_new_modes_body: {
    th: "สลับโหมดได้ในการ์ดเส้นทาง",
    en: "Switch between them on the route card",
  },
  whats_new_eta: { th: "เวลาเดินทางโดยประมาณ", en: "Approximate travel time" },
  whats_new_eta_body: {
    th: "จากตารางเดินรถเมื่อมีข้อมูล นอกนั้นประมาณจากความเร็วเฉลี่ย",
    en: "From the published timetable where there is one, otherwise estimated",
  },
  whats_new_edit: { th: "เปลี่ยนต้นทางหรือปลายทาง", en: "Change one end" },
  whats_new_edit_body: {
    th: "แตะถังขยะเพื่อเลือกสถานีใหม่ หรือ × เพื่อปิดเส้นทาง",
    en: "Tap the bin to pick another station, or × to close the route",
  },
  whats_new_share: { th: "แชร์เส้นทาง", en: "Share a route" },
  whats_new_share_body: {
    th: "ส่งลิงก์ที่เปิดแล้วเห็นเส้นทางเดียวกัน",
    en: "Send a link that opens the same route",
  },
  whats_new_done: { th: "เข้าใจแล้ว", en: "Got it" },
  whats_new_badge: { th: "ใหม่", en: "New" },
  whats_new_dont_show: { th: "ไม่ต้องแสดงอีก", en: "Don't show again" },
  route_unset_from: { th: "ล้างต้นทาง", en: "Clear origin" },
  route_unset_to: { th: "ล้างปลายทาง", en: "Clear destination" },
  route_same_station: {
    th: "ต้นทางและปลายทางเป็นสถานีเดียวกัน",
    en: "Origin and destination are the same station",
  },
  route_none: { th: "ไม่พบเส้นทาง", en: "No route found" },
  route_block_not_open: { th: "ยังไม่เปิดให้บริการ", en: "Not open yet" },
  route_block_not_in_service: {
    th: "ไม่ได้ให้บริการ",
    en: "Not in service",
  },
  route_block_suspended: { th: "งดให้บริการชั่วคราว", en: "Suspended" },
  route_block_other_year: {
    th: "หาเส้นทางได้เฉพาะเครือข่ายปัจจุบัน",
    en: "Routing uses today's network",
  },
};

export function t(key: string, lang: Lang): string {
  return DICTIONARY[key]?.[lang] ?? key;
}
