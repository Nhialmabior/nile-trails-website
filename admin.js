import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const $ = id => document.getElementById(id);
const loginBox = $("admin-login");
const panel = $("admin-panel");
let supabase;
let currentUser;

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = value => new Intl.NumberFormat("en-KE", {style:"currency",currency:"KES",maximumFractionDigits:0}).format(Number(value)||0);
const dateText = value => value ? new Date(value + "T00:00:00").toLocaleDateString("en-KE",{day:"numeric",month:"short",year:"numeric"}) : "Date not set";

async function init() {
  try {
    const response = await fetch("/api/config");
    const config = await response.json();
    if (!config.supabaseUrl || !config.supabaseAnonKey) throw new Error("The team dashboard is not configured yet. Supabase setup is still required.");
    supabase = createClient(config.supabaseUrl, config.supabaseAnonKey);
    const {data:{session}} = await supabase.auth.getSession();
    if (session) await showDashboard(session.user);
  } catch (error) {
    $("login-message").textContent = error.message;
  }
}

$("login-form").addEventListener("submit", async event => {
  event.preventDefault();
  $("login-message").textContent = "Signing in…";
  const {data,error} = await supabase.auth.signInWithPassword({email:$("admin-email").value.trim(),password:$("admin-password").value});
  if (error) { $("login-message").textContent = error.message; return; }
  await showDashboard(data.user);
});

async function showDashboard(user) {
  currentUser = user;
  const {data:admin,error} = await supabase.from("admin_users").select("user_id").eq("user_id",user.id).maybeSingle();
  if (error || !admin) {
    await supabase.auth.signOut();
    $("login-message").textContent = "This account has not been authorised as a Nile Trails administrator.";
    return;
  }
  loginBox.hidden = true;
  panel.hidden = false;
  await Promise.all([loadEvents(),loadBookings()]);
}

$("sign-out").addEventListener("click", async () => { await supabase.auth.signOut(); panel.hidden=true; loginBox.hidden=false; $("login-form").reset(); });

async function loadEvents() {
  const target = $("admin-events");
  const {data,error} = await supabase.from("events").select("*").order("event_date",{ascending:true});
  if (error) { target.textContent = error.message; return; }
  if (!data.length) { target.textContent = "No events have been added yet. Use the form to create the first event."; return; }
  target.innerHTML = data.map(event => `<article class="admin-list-item"><div><strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(event.destination)} · ${dateText(event.event_date)} · ${money(event.price_kes)}</span><small>${event.published ? "Published" : "Draft"} · Capacity: ${event.capacity}</small></div><div class="admin-item-actions"><button class="text-action" data-edit="${event.id}">Edit</button><button class="text-action" data-publish="${event.id}" data-value="${event.published}">${event.published ? "Unpublish" : "Publish"}</button></div></article>`).join("");
  target.querySelectorAll("[data-edit]").forEach(button => button.addEventListener("click",()=>editEvent(data.find(item=>item.id===button.dataset.edit))));
  target.querySelectorAll("[data-publish]").forEach(button => button.addEventListener("click",()=>togglePublish(button.dataset.publish,button.dataset.value==="true")));
}

function editEvent(event) {
  $("event-id").value=event.id; $("event-title").value=event.title; $("event-slug").value=event.slug;
  $("event-destination").value=event.destination; $("event-date").value=event.event_date;
  $("event-time").value=event.start_time||""; $("event-description").value=event.description;
  $("event-image").value=event.image_url||""; $("event-ticket-url").value=event.ticket_url||""; $("event-price").value=event.price_kes;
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
  $("event-message").textContent="Saving event…";
  const id=$("event-id").value;
  const payload={
    title:$("event-title").value.trim(),slug:$("event-slug").value.trim().toLowerCase(),
    destination:$("event-destination").value.trim(),event_date:$("event-date").value,
    start_time:$("event-time").value||null,description:$("event-description").value.trim(),
    image_url:$("event-image").value.trim()||null,ticket_url:$("event-ticket-url").value.trim()||null,price_kes:Number($("event-price").value),
    capacity:Number($("event-capacity").value),published:$("event-published").checked,
    updated_at:new Date().toISOString()
  };
  const result=id ? await supabase.from("events").update(payload).eq("id",id) : await supabase.from("events").insert(payload);
  if(result.error){$("event-message").textContent=result.error.message;return;}
  $("event-message").textContent="Event saved.";
  resetEventForm(); await loadEvents();
});

function resetEventForm(){
  $("event-form").reset(); $("event-id").value=""; $("event-price").value=0; $("event-capacity").value=30;
  $("event-form-heading").textContent="Add an event";
}
$("event-reset").addEventListener("click",resetEventForm);

async function loadBookings() {
  const target=$("admin-bookings-list");
  target.textContent="Loading booking requests…";
  const {data,error}=await supabase.from("bookings").select("id,reference,customer_name,email,phone,quantity,total_kes,booking_status,payment_status,created_at,events(title,event_date)").order("created_at",{ascending:false}).limit(100);
  if(error){target.textContent=error.message;return;}
  if(!data.length){target.textContent="No booking requests have been received yet.";return;}
  target.innerHTML=data.map(booking=>`<article class="admin-booking-item"><div class="admin-booking-main"><strong>${escapeHtml(booking.reference)} · ${escapeHtml(booking.customer_name)}</strong><span>${escapeHtml(booking.events?.title||"Event")} · ${dateText(booking.events?.event_date)}</span><small>${escapeHtml(booking.email)} · ${escapeHtml(booking.phone)}</small><small>${booking.quantity} place(s) · ${money(booking.total_kes)} · Payment: ${escapeHtml(booking.payment_status)}</small></div><label class="status-control">Request status<select data-booking-status="${booking.id}"><option value="pending_review" ${booking.booking_status==="pending_review"?"selected":""}>Pending review</option><option value="approved" ${booking.booking_status==="approved"?"selected":""}>Approved</option><option value="cancelled" ${booking.booking_status==="cancelled"?"selected":""}>Cancelled</option></select></label></article>`).join("");
  target.querySelectorAll("[data-booking-status]").forEach(select=>select.addEventListener("change",()=>updateBookingStatus(select.dataset.bookingStatus,select.value)));
}

async function updateBookingStatus(id,status){
  const {error}=await supabase.from("bookings").update({booking_status:status,updated_at:new Date().toISOString()}).eq("id",id);
  if(error){alert(error.message);await loadBookings();}
}
$("refresh-bookings").addEventListener("click",loadBookings);
init();
