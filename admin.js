import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = id => document.getElementById(id);
const loginBox = $("admin-login");
const panel = $("admin-panel");
let supabase;
let bookingRows = [];
let bookingOffset = 0;
const BOOKING_PAGE_SIZE = 200;
let bookingHasMore = false;

// Admin inactivity policy: sign out after 30 minutes without user activity.
const INACTIVITY_LIMIT_MS = 30 * 60 * 1000;
const SESSION_WARNING_MS = 28 * 60 * 1000;
let inactivityTimer = null;
let warningTimer = null;
let adminSessionActive = false;
const activityEvents = ["pointerdown","pointermove","keydown","scroll","touchstart","click"];

function hideInactivityWarning() {
  const warning = $("admin-inactivity-warning");
  if (warning) warning.hidden = true;
}
function clearInactivityTimers() {
  clearTimeout(inactivityTimer);
  clearTimeout(warningTimer);
  inactivityTimer = null;
  warningTimer = null;
  hideInactivityWarning();
}
function stopInactivityMonitor() {
  adminSessionActive = false;
  clearInactivityTimers();
  activityEvents.forEach(type => document.removeEventListener(type, registerAdminActivity));
}
function showInactivityWarning() {
  if (!adminSessionActive) return;
  let warning = $("admin-inactivity-warning");
  if (!warning) {
    warning = document.createElement("div");
    warning.id = "admin-inactivity-warning";
    warning.setAttribute("role","status");
    warning.style.cssText = "position:fixed;z-index:9999;right:20px;bottom:20px;max-width:min(420px,calc(100vw - 40px));padding:18px 20px;background:#18382f;color:#fff;border:1px solid #c9a34a;border-radius:8px;box-shadow:0 12px 36px rgba(0,0,0,.2);font:14px/1.5 Arial,sans-serif";
    warning.innerHTML = '<strong style="display:block;margin-bottom:5px">Session expiring soon</strong><span style="display:block;margin-bottom:12px">You have been inactive for 28 minutes. You will be signed out in 2 minutes.</span><button type="button" id="admin-stay-signed-in" style="background:#c9a34a;color:#18382f;border:0;border-radius:4px;padding:9px 14px;font-weight:700;cursor:pointer">Stay signed in</button>';
    document.body.appendChild(warning);
    $("admin-stay-signed-in").addEventListener("click", registerAdminActivity);
  }
  warning.hidden = false;
}
function registerAdminActivity() {
  if (!adminSessionActive) return;
  clearInactivityTimers();
  warningTimer = setTimeout(showInactivityWarning, SESSION_WARNING_MS);
  inactivityTimer = setTimeout(expireAdminSession, INACTIVITY_LIMIT_MS);
}
async function expireAdminSession() {
  if (!adminSessionActive) return;
  stopInactivityMonitor();
  try { await supabase.auth.signOut({scope:"local"}); } catch (error) { console.error("Automatic sign-out failed:", error); }
  panel.hidden = true;
  loginBox.hidden = false;
  $("admin-recovery").hidden = true;
  $("login-form").reset();
  $("login-message").textContent = "You were automatically signed out after 30 minutes of inactivity. Please sign in again.";
}
function startInactivityMonitor() {
  stopInactivityMonitor();
  adminSessionActive = true;
  activityEvents.forEach(type => document.addEventListener(type, registerAdminActivity, {passive:true}));
  registerAdminActivity();
}
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = value => new Intl.NumberFormat("en-KE", {style:"currency",currency:"KES",maximumFractionDigits:0}).format(Number(value)||0);
const dateText = value => value ? new Date(value + "T00:00:00").toLocaleDateString("en-KE",{day:"numeric",month:"short",year:"numeric"}) : "Date not set";

function dismissAdminLoader() {
  const loader = $("site-loader");
  if (!loader) return;
  loader.classList.add("is-hidden");
  window.setTimeout(() => loader.remove(), 350);
}
function withTimeout(promise, milliseconds, message) {
  let timeoutId;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error(message)), milliseconds);
    })
  ]).finally(() => window.clearTimeout(timeoutId));
}

async function init() {
  try {
    const controller = new AbortController();
    const response = await withTimeout(
      fetch("/api/config", {headers:{"Accept":"application/json"},signal:controller.signal}),
      10000,
      "The sign-in service is taking too long to respond. Please refresh the page and try again."
    ).catch(error => { controller.abort(); throw error; });
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("application/json")) {
      throw new Error("The sign-in configuration endpoint returned a webpage instead of JSON (HTTP " + response.status + "). Please check the Vercel deployment and /api/config route.");
    }
    const config = await response.json();
    if (!response.ok || !config.supabaseUrl || !config.supabaseAnonKey) throw new Error(config.error || "The dashboard could not load its Supabase configuration. Please contact the website administrator.");
    supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
    supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "PASSWORD_RECOVERY" && session) {
        loginBox.hidden = true;
        panel.hidden = true;
        $("admin-recovery").hidden = false;
      }
    });
    // Do not keep the full-page loader over the login or dashboard while
    // Supabase restores a session or fetches dashboard records.
    dismissAdminLoader();
    const {data:{session},error} = await withTimeout(
      supabase.auth.getSession(),
      10000,
      "Restoring your sign-in session is taking too long. Please refresh and try again."
    );
    if (error) throw error;
    if (session) await showDashboard(session.user);
  } catch (error) {
    $("login-message").textContent = error.message || "Unable to initialise sign in.";
  } finally {
    dismissAdminLoader();
  }
}

function setButtonLoading(button, loading, label) {
  if (!button) return;
  button.disabled = loading;
  button.classList.toggle("is-loading", loading);
  const text = button.querySelector(".button-label");
  if (text && label) text.textContent = loading ? label : button.dataset.defaultLabel;
}
["login-submit","recovery-submit"].forEach(id => {
  const button = $(id);
  if (button) button.dataset.defaultLabel = button.querySelector(".button-label")?.textContent || "";
});
$("toggle-password").addEventListener("click", () => togglePasswordVisibility("admin-password","toggle-password"));
$("toggle-new-password").addEventListener("click", () => togglePasswordVisibility("new-admin-password","toggle-new-password"));
function togglePasswordVisibility(inputId, buttonId) {
  const input = $(inputId), button = $(buttonId);
  const visible = input.type === "password";
  input.type = visible ? "text" : "password";
  button.setAttribute("aria-pressed", String(visible));
  button.setAttribute("aria-label", visible ? "Hide password" : "Show password");
  button.querySelector(".password-toggle-text").textContent = visible ? "Hide" : "Show";
}
$("forgot-password").addEventListener("click", async () => {
  const email = $("admin-email").value.trim();
  const message = $("login-message");
  if (!supabase) { message.textContent = "The sign-in service is not ready. Refresh the page and try again."; return; }
  if (!email) { message.textContent = "Enter your administrator email address first."; $("admin-email").focus(); return; }
  const button = $("forgot-password");
  button.disabled = true;
  message.textContent = "Sending password reset instructions…";
  try {
    const {error} = await supabase.auth.resetPasswordForEmail(email, {redirectTo: window.location.origin + "/admin.html"});
    if (error) throw error;
    message.textContent = "If an account exists for that email, password reset instructions have been sent. Check your inbox and spam folder.";
  } catch (error) { message.textContent = error.message || "Could not send password reset email. Please try again."; }
  finally { button.disabled = false; }
});
$("recovery-form").addEventListener("submit", async event => {
  event.preventDefault();
  const password = $("new-admin-password").value;
  const confirmation = $("confirm-admin-password").value;
  const message = $("recovery-message");
  if (password.length < 8) { message.textContent = "Use at least 8 characters for your new password."; return; }
  if (password !== confirmation) { message.textContent = "The passwords do not match."; return; }
  const button = $("recovery-submit");
  setButtonLoading(button,true,"Updating…");
  message.textContent = "";
  try {
    const {data,error} = await supabase.auth.updateUser({password});
    if (error) throw error;
    $("admin-recovery").hidden = true;
    $("recovery-form").reset();
    await showDashboard(data.user);
  } catch (error) { message.textContent = error.message || "Could not update the password. Request a new reset link."; }
  finally { setButtonLoading(button,false); }
});
$("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  if (!supabase) { $("login-message").textContent = "The sign-in service is not ready. Refresh the page and try again."; return; }
  const button = $("login-submit");
  setButtonLoading(button,true,"Signing in…");
  $("login-message").textContent = "";
  try {
    const {data,error} = await supabase.auth.signInWithPassword({email:$("admin-email").value.trim(),password:$("admin-password").value});
    if (error) throw error;
    await showDashboard(data.user);
  } catch (error) { $("login-message").textContent = error.message || "Unable to sign in. Please try again."; }
  finally { setButtonLoading(button,false); }
});

async function showDashboard(user) {
  let result;
  try {
    result = await withTimeout(
      supabase.from("admin_users").select("user_id").eq("user_id",user.id).maybeSingle(),
      12000,
      "Administrator verification is taking too long. Check your connection and try signing in again."
    );
  } catch (error) {
    $("login-message").textContent = error.message || "Could not verify administrator access. Please try again.";
    return;
  }
  const {data:admin,error} = result;
  if (error || !admin) {
    await supabase.auth.signOut();
    $("login-message").textContent = error ? "Could not verify administrator access. Please try again or contact the system administrator." : "This account has not been authorised as a Nile Trails administrator.";
    return;
  }
  $("admin-welcome").textContent = "Signed in as " + (user.email || "authorised administrator");
  loginBox.hidden = true;
  panel.hidden = false;
  startInactivityMonitor();
  // Show the authorised workspace immediately; its two data panels load
  // independently and can no longer hold the page behind a full-screen loader.
  void loadEvents();
  void loadBookings();
  void loadFinance();
}

$("sign-out").addEventListener("click", async () => {
  stopInactivityMonitor();
  await supabase.auth.signOut({scope:"local"});
  panel.hidden=true; loginBox.hidden=false; $("login-form").reset();
  $("login-message").textContent="You have signed out.";
});

async function loadEvents() {
  const target = $("admin-events");
  target.textContent = "Loading events…";
  let result;
  try {
    result = await withTimeout(
      supabase.from("events").select("*").order("event_date",{ascending:true}),
      15000,
      "Loading events timed out. Check your connection and use Refresh to try again."
    );
  } catch (error) { target.textContent = error.message || "Could not load events. Please try again."; return; }
  const {data,error} = result;
  if (error) { target.textContent = "Could not load events: " + error.message; return; }
  const events = data || [];
  $("stat-events").textContent = events.length;
  $("stat-published").textContent = events.filter(event=>event.published).length;
  if (!events.length) { target.textContent = "No events have been added yet. Use the form to create the first event."; return; }
  target.innerHTML = events.map(event => `<article class="admin-list-item"><div><strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.destination)} · ${dateText(event.event_date)} · ${money(event.price_kes)}</span><small>${event.published ? "Published" : "Draft"} · Capacity: ${event.capacity} · ${event.event_date < new Date().toISOString().slice(0,10) ? "Past event / archive" : "Upcoming or scheduled"}</small></div><div class="admin-item-actions"><button class="text-action" data-edit="${event.id}">Edit</button><button class="text-action" data-publish="${event.id}" data-value="${event.published}">${event.published ? "Unpublish" : "Publish"}</button></div></article>`).join("");
  target.querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click",()=>editEvent(events.find(item=>item.id===button.dataset.edit))));
  target.querySelectorAll("[data-publish]").forEach(button => button.addEventListener("click",()=>togglePublish(button.dataset.publish,button.dataset.value==="true")));
}

let selectedPosterPreviewUrl = null;
const POSTER_BUCKET = "event-posters";
const MAX_POSTER_BYTES = 8 * 1024 * 1024;
const allowedPosterTypes = ["image/jpeg","image/png","image/webp"];
function clearPosterPreview() { if (selectedPosterPreviewUrl) URL.revokeObjectURL(selectedPosterPreviewUrl); selectedPosterPreviewUrl = null; }
function showPosterPreview(file, existingUrl = "") {
  const preview=$("event-poster-preview"), image=$("event-poster-preview-image"), label=$("event-poster-preview-label");
  clearPosterPreview();
  const source=file ? (selectedPosterPreviewUrl=URL.createObjectURL(file)) : existingUrl;
  if (!source) { preview.hidden=true; image.removeAttribute("src"); return; }
  image.src=source; label.textContent=file ? file.name : "Current event poster"; preview.hidden=false;
}
$("event-poster-file").addEventListener("change",()=>{
  const file=$("event-poster-file").files?.[0];
  if(!file){showPosterPreview(null,$("event-image-url").value||"");return;}
  if(!allowedPosterTypes.includes(file.type)){ $("event-message").textContent="Choose a JPG, PNG or WebP image."; $("event-poster-file").value=""; return; }
  if(file.size>MAX_POSTER_BYTES){ $("event-message").textContent="The poster is too large. Maximum file size is 8 MB."; $("event-poster-file").value=""; return; }
  $("event-message").textContent=""; showPosterPreview(file);
});
async function uploadEventPoster(file,slug){
  if(!allowedPosterTypes.includes(file.type)) throw new Error("Choose a JPG, PNG or WebP image.");
  if(file.size>MAX_POSTER_BYTES) throw new Error("The poster is too large. Maximum file size is 8 MB.");
  const extension=file.type==="image/jpeg"?"jpg":file.type==="image/png"?"png":"webp";
  const safeSlug=slug.toLowerCase().replace(/[^a-z0-9-]+/g,"-").replace(/^-|-$/g,"")||"event";
  const unique=crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2);
  const path=`events/${safeSlug}-${unique}.${extension}`;
  const {error}=await supabase.storage.from(POSTER_BUCKET).upload(path,file,{cacheControl:"31536000",contentType:file.type,upsert:false});
  if(error) throw new Error("Poster upload failed: "+error.message);
  const {data}=supabase.storage.from(POSTER_BUCKET).getPublicUrl(path);
  if(!data?.publicUrl) throw new Error("The poster uploaded, but its public image address could not be generated.");
  return data.publicUrl;
}
function editEvent(event) {
  if (!event) return;
  $("event-id").value=event.id; $("event-title").value=event.title; $("event-slug").value=event.slug;
  $("event-destination").value=event.destination; $("event-date").value=event.event_date;
  $("event-time").value=event.start_time||""; $("event-description").value=event.description;
  $("event-image-url").value=event.image_url||""; $("event-poster-file").value=""; showPosterPreview(null,event.image_url||""); $("event-ticket-url").value=event.ticket_url||""; $("event-price").value=event.price_kes;
  $("event-capacity").value=event.capacity; $("event-published").checked=event.published;
  $("event-form-heading").textContent="Edit event";
  $("event-form").scrollIntoView({behavior:"smooth",block:"start"});
}

async function togglePublish(id,currentlyPublished) {
  const {error}=await supabase.from("events").update({published:!currentlyPublished,updated_at:new Date().toISOString()}).eq("id",id);
  if(error) alert(error.message); else await loadEvents();
}

$("event-title").addEventListener("input", () => {
  if (!$("event-id").value) $("event-slug").value=$("event-title").value.toLowerCase().trim().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
});

$("event-form").addEventListener("submit", async event => {
  event.preventDefault();
  const id=$("event-id").value;
  const posterFile=$("event-poster-file").files?.[0] || null;
  if(!id&&!posterFile){$("event-message").textContent="Please upload an event poster before creating the event.";return;}
  const payload={
    title:$("event-title").value.trim(),slug:$("event-slug").value.trim().toLowerCase(),
    destination:$("event-destination").value.trim(),event_date:$("event-date").value,
    start_time:$("event-time").value||null,description:$("event-description").value.trim(),
    image_url:$("event-image-url").value.trim()||null,ticket_url:$("event-ticket-url").value.trim()||null,
    price_kes:Number($("event-price").value),capacity:Number($("event-capacity").value),
    published:$("event-published").checked,updated_at:new Date().toISOString()
  };
  try {
    if(posterFile){$("event-message").textContent="Uploading poster…";payload.image_url=await uploadEventPoster(posterFile,payload.slug);}
    $("event-message").textContent="Saving event…";
    const result=id?await supabase.from("events").update(payload).eq("id",id):await supabase.from("events").insert(payload);
    if(result.error) throw result.error;
  } catch(error){$("event-message").textContent=error.message||"Could not save the event.";return;}
  $("event-message").textContent="Event saved successfully.";
  resetEventForm(); await loadEvents();
});
function resetEventForm(){
  clearPosterPreview(); $("event-form").reset(); $("event-id").value=""; $("event-image-url").value="";
  $("event-poster-preview").hidden=true; $("event-price").value=0; $("event-capacity").value=30;
  $("event-form-heading").textContent="Add an event"; $("event-message").textContent="";
}
$("event-reset").addEventListener("click",resetEventForm);
$("refresh-events").addEventListener("click",loadEvents);

async function loadBookings(loadOlder = false) {
  const target=$("admin-bookings-list");
  if (!loadOlder) {
    bookingOffset = 0;
    bookingRows = [];
    target.textContent="Loading booking requests…";
  }
  const from = bookingOffset;
  const to = from + BOOKING_PAGE_SIZE - 1;
  let result;
  try {
    result = await withTimeout(
      supabase.from("bookings").select("id,reference,customer_name,email,phone,quantity,total_kes,customer_notes,booking_status,payment_status,created_at,events(title,event_date)").order("created_at",{ascending:false}).range(from,to),
      15000,
      "Loading bookings timed out. Check your connection and use Refresh to try again."
    );
  } catch(error) {
    target.textContent=error.message||"Could not load bookings. Please try again.";
    return;
  }
  const {data,error}=result;
  if(error){target.textContent="Could not load bookings: "+error.message;return;}
  const page=data||[];
  bookingRows = loadOlder ? bookingRows.concat(page) : page;
  bookingOffset = bookingRows.length;
  bookingHasMore = page.length === BOOKING_PAGE_SIZE;
  $("load-older-bookings").hidden = !bookingHasMore;
  $("booking-page-status").textContent = bookingRows.length
    ? "Showing the latest "+bookingRows.length+" booking requests. Use Load older bookings to continue."
    : "No booking requests have been received yet.";
  $("stat-pending").textContent=bookingRows.filter(row=>row.booking_status==="pending_review").length;
  $("stat-approved").textContent=bookingRows.filter(row=>row.booking_status==="approved").reduce((sum,row)=>sum+Number(row.quantity||0),0);
  renderBookings();
}
function renderBookings() {
  const target=$("admin-bookings-list");
  const term=$("booking-search").value.trim().toLowerCase();
  const status=$("booking-filter").value;
  const filtered=bookingRows.filter(b=>{
    const haystack=[b.reference,b.customer_name,b.email,b.phone,b.events?.title].join(" ").toLowerCase();
    return (!term||haystack.includes(term))&&(status==="all"||b.booking_status===status);
  });
  if(!filtered.length){target.textContent=bookingRows.length?"No booking requests match these filters.":"No booking requests have been received yet.";return;}
  target.innerHTML=filtered.map(booking=>`<article class="admin-booking-item"><div class="admin-booking-main"><strong>${escapeHtml(booking.reference)} · ${escapeHtml(booking.customer_name)}</strong><span>${escapeHtml(booking.events?.title||"Event")} · ${dateText(booking.events?.event_date)}</span><small>${escapeHtml(booking.email)} · ${escapeHtml(booking.phone)}</small><small>${booking.quantity} place(s) · ${money(booking.total_kes)} · Payment: ${escapeHtml(booking.payment_status)}</small>${booking.customer_notes?'<small>Customer note: '+escapeHtml(booking.customer_notes)+'</small>':''}<small>Received: ${dateText(booking.created_at?.slice(0,10))}</small></div><label class="status-control">Request status<select data-booking-status="${booking.id}"><option value="pending_review" ${booking.booking_status==="pending_review"?"selected":""}>Pending review</option><option value="approved" ${booking.booking_status==="approved"?"selected":""}>Approved</option><option value="cancelled" ${booking.booking_status==="cancelled"?"selected":""}>Cancelled</option></select></label></article>`).join("");
  target.querySelectorAll("[data-booking-status]").forEach(select=>select.addEventListener("change",()=>updateBookingStatus(select.dataset.bookingStatus,select.value)));
}
async function updateBookingStatus(id,status){
  const select=document.querySelector('[data-booking-status="'+id+'"]');
  const previousStatus=bookingRows.find(row=>row.id===id)?.booking_status;
  if(select) select.disabled=true;
  try {
    const {error}=await withTimeout(
      supabase.from("bookings").update({booking_status:status,updated_at:new Date().toISOString()}).eq("id",id),
      15000,
      "Updating this booking timed out. Refresh the booking list to confirm its current status."
    );
    if(error) throw error;
    await loadBookings();
  } catch(error) {
    alert(error.message || "The booking status could not be updated. Please try again.");
    if(select && previousStatus) select.value=previousStatus;
  } finally {
    if(select && select.isConnected) select.disabled=false;
  }
}
$("booking-search").addEventListener("input",renderBookings);
$("booking-filter").addEventListener("change",renderBookings);
$("refresh-bookings").addEventListener("click",()=>loadBookings());
$("load-older-bookings").addEventListener("click",()=>loadBookings(true));

const FINANCE_INCOME_TABLE = "finance_income_records";
const FINANCE_EXPENSE_TABLE = "finance_expense_records";
const financeCategoryLabels = {
  sponsorship:"Sponsorship",partnership:"Partnership",merchandise:"Merchandise",other:"Other",
  transport:"Transport",accommodation:"Accommodation",park_fees:"Park / entry fees",equipment:"Equipment",
  marketing:"Marketing",operations:"Operations"
};
const todayDate = () => new Date().toLocaleDateString("en-CA",{timeZone:"Africa/Nairobi"});
$("income-date").value = todayDate();
$("expense-date").value = todayDate();

async function fetchAllPaymentRows() {
  const rows = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const {data,error} = await supabase.from("bookings").select("total_kes,payment_status").in("payment_status",["paid","refunded"]).order("created_at",{ascending:true}).range(from,from+pageSize-1);
    if(error) throw error;
    rows.push(...(data||[]));
    if(!data || data.length < pageSize) break;
  }
  return rows;
}
async function fetchAllFinanceRecords(table,dateColumn) {
  const rows=[];
  const pageSize=1000;
  for(let from=0;;from+=pageSize){
    const {data,error}=await supabase.from(table).select("*").order(dateColumn,{ascending:false}).order("created_at",{ascending:false}).range(from,from+pageSize-1);
    if(error) throw error;
    rows.push(...(data||[]));
    if(!data||data.length<pageSize) break;
  }
  return rows;
}
async function loadFinance() {
  const incomeTarget=$("income-records"), expenseTarget=$("expense-records");
  incomeTarget.textContent="Loading income records…";
  expenseTarget.textContent="Loading expense records…";
  try {
    const [payments,incomeRows,expenseRows]=await Promise.all([
      fetchAllPaymentRows(),
      fetchAllFinanceRecords(FINANCE_INCOME_TABLE,"received_on"),
      fetchAllFinanceRecords(FINANCE_EXPENSE_TABLE,"expense_date")
    ]);
    const grossRevenue=payments.filter(row=>row.payment_status==="paid").reduce((sum,row)=>sum+Number(row.total_kes||0),0);
    const refunds=payments.filter(row=>row.payment_status==="refunded").reduce((sum,row)=>sum+Number(row.total_kes||0),0);
    const otherIncome=incomeRows.reduce((sum,row)=>sum+Number(row.amount_kes||0),0);
    const expenses=expenseRows.reduce((sum,row)=>sum+Number(row.amount_kes||0),0);
    const totalIncome=grossRevenue-refunds+otherIncome;
    $("finance-revenue").textContent=money(grossRevenue);
    $("finance-refunds").textContent=money(refunds);
    $("finance-other-income").textContent=money(otherIncome);
    $("finance-total-income").textContent=money(totalIncome);
    $("finance-expenses").textContent=money(expenses);
    $("finance-profit").textContent=money(totalIncome-expenses);
    $("finance-profit").classList.toggle("finance-negative",totalIncome-expenses<0);
    renderFinanceRecords(incomeTarget,incomeRows.slice(0,200),"income");
    renderFinanceRecords(expenseTarget,expenseRows.slice(0,200),"expense");
  } catch(error) {
    incomeTarget.textContent=error.message||"Unable to load financial records.";
    expenseTarget.textContent="Financial overview could not be refreshed. Check that the finance database migration has been applied.";
    ["finance-revenue","finance-refunds","finance-other-income","finance-total-income","finance-expenses","finance-profit"].forEach(id=>$(id).textContent="—");
  }
}
function renderFinanceRecords(target,rows,type) {
  if(!rows.length){target.textContent=type==="income"?"No other income has been recorded yet.":"No expenses have been recorded yet.";return;}
  const dateKey=type==="income"?"received_on":"expense_date";
  target.innerHTML=rows.map(row=>'<article class="admin-list-item"><div><strong>'+escapeHtml(row.description)+'</strong><span>'+escapeHtml(financeCategoryLabels[row.category]||row.category)+' · '+dateText(row[dateKey])+'</span><small>'+money(row.amount_kes)+'</small></div><div class="admin-item-actions"><button class="text-action" type="button" data-finance-delete="'+row.id+'" data-finance-type="'+type+'">Delete</button></div></article>').join("");
  target.querySelectorAll("[data-finance-delete]").forEach(button=>button.addEventListener("click",()=>deleteFinanceRecord(button.dataset.financeType,button.dataset.financeDelete)));
}
async function saveFinanceRecord(type) {
  const isIncome=type==="income";
  const form=$(isIncome?"income-form":"expense-form");
  const message=$(isIncome?"income-message":"expense-message");
  const submit=form.querySelector('button[type="submit"]');
  const description=$(isIncome?"income-description":"expense-description").value.trim();
  const category=$(isIncome?"income-category":"expense-category").value;
  const amount=Number($(isIncome?"income-amount":"expense-amount").value);
  const date=$(isIncome?"income-date":"expense-date").value;
  if(!description||!Number.isSafeInteger(amount)||amount<=0||!date){message.textContent="Enter a description, valid amount and date.";return;}
  submit.disabled=true; message.textContent="Saving record…";
  try {
    const table=isIncome?FINANCE_INCOME_TABLE:FINANCE_EXPENSE_TABLE;
    const payload={description,category,amount_kes:amount};
    payload[isIncome?"received_on":"expense_date"]=date;
    const {error}=await supabase.from(table).insert(payload);
    if(error) throw error;
    form.reset();
    $(isIncome?"income-date":"expense-date").value=todayDate();
    message.textContent="Record saved.";
    await loadFinance();
  } catch(error) { message.textContent=error.message||"Could not save this record."; }
  finally { submit.disabled=false; }
}
async function deleteFinanceRecord(type,id) {
  if(!window.confirm("Delete this financial record? This cannot be undone.")) return;
  const table=type==="income"?FINANCE_INCOME_TABLE:FINANCE_EXPENSE_TABLE;
  const {error}=await supabase.from(table).delete().eq("id",id);
  if(error){alert(error.message||"Could not delete the record.");return;}
  await loadFinance();
}
$("income-form").addEventListener("submit",event=>{event.preventDefault();void saveFinanceRecord("income");});
$("expense-form").addEventListener("submit",event=>{event.preventDefault();void saveFinanceRecord("expense");});
$("refresh-finance").addEventListener("click",loadFinance);

init();
