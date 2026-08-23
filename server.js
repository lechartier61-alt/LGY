'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { URL } = require('url');

const PORT = Number(process.env.PORT || 3000);
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const PUBLIC_DIR = path.join(__dirname, 'public');
const SEED_DATA_DIR = path.join(__dirname, 'data');
const RAILWAY_VOLUME_MOUNT_PATH = String(process.env.RAILWAY_VOLUME_MOUNT_PATH || '').trim();
const STORAGE_ROOT = String(process.env.STORAGE_DIR || RAILWAY_VOLUME_MOUNT_PATH || '').trim();
const DATA_DIR = STORAGE_ROOT ? path.join(path.resolve(STORAGE_ROOT), 'data') : SEED_DATA_DIR;
const UPLOADS_DIR = STORAGE_ROOT ? path.join(path.resolve(STORAGE_ROOT), 'uploads') : path.join(PUBLIC_DIR, 'uploads');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const PROMOS_FILE = path.join(DATA_DIR, 'promos.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.log');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');
const WITHDRAWALS_FILE = path.join(DATA_DIR, 'withdrawals.json');
const EMAIL_LOG_FILE = path.join(DATA_DIR, 'email-log.json');
const RESEND_API_KEY = String(process.env.RESEND_API_KEY || '').trim();
const RESEND_API_BASE = String(process.env.RESEND_API_BASE || 'https://api.resend.com').replace(/\/+$/,'');
const RESEND_FROM_EMAIL = String(process.env.RESEND_FROM_EMAIL || '').trim();
const RESEND_REPLY_TO = String(process.env.RESEND_REPLY_TO || '').trim();
const SUMUP_API_KEY = String(process.env.SUMUP_API_KEY || '').trim();
const SUMUP_MERCHANT_CODE = String(process.env.SUMUP_MERCHANT_CODE || '').trim();
const SUMUP_API_BASE = String(process.env.SUMUP_API_BASE || 'https://api.sumup.com').replace(/\/+$/,'');
const APP_URL = String(process.env.APP_URL || (IS_PROD ? 'https://lgy.fr' : `http://localhost:${PORT}`)).replace(/\/+$/,'');
const ADMIN_EMAIL = String(process.env.ADMIN_EMAIL || 'admin@lgy.fr').trim().toLowerCase();
const ADMIN_PASSWORD_ENV = String(process.env.ADMIN_PASSWORD || '').trim();
const ADMIN_PASSWORD_HASH_ENV = String(process.env.ADMIN_PASSWORD_HASH || '').trim();
let ADMIN_PASSWORD_HASH = '';
let TOKEN_SECRET = process.env.TOKEN_SECRET || '';
const GENERATED_SECRET_FILE = path.join(DATA_DIR, '.token-secret');
const GENERATED_ADMIN_FILE = path.join(DATA_DIR, '.admin-bootstrap.json');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const CONFIGURED_ALLOWED_HOSTS = String(process.env.ALLOWED_HOSTS || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean);
const RAILWAY_PUBLIC_HOST = String(process.env.RAILWAY_PUBLIC_DOMAIN || '').trim().toLowerCase();
const PUBLIC_MODE = IS_PROD || Boolean(RAILWAY_PUBLIC_HOST) || /^https:\/\//i.test(APP_URL);
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`, 'localhost', '127.0.0.1', 'lgy.fr', 'www.lgy.fr', RAILWAY_PUBLIC_HOST, ...CONFIGURED_ALLOWED_HOSTS].filter(Boolean));
const ORDER_STATUSES = new Set(['Commande reçue','Commande acceptée','En préparation','Prête au retrait','En livraison','Livrée / récupérée','Annulée']);
const PAYMENT_STATUSES = new Set(['À régler','Payé','Remboursé','Échec']);
const MUTATING_METHODS = new Set(['POST','PUT','PATCH','DELETE']);
const rateBuckets = new Map();
const sumupReconcileLocks = new Map();

fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
fs.mkdirSync(UPLOADS_DIR, { recursive: true, mode: 0o700 });
const DATA_FILES = [PRODUCTS_FILE, ORDERS_FILE, PROMOS_FILE, SETTINGS_FILE, CUSTOMERS_FILE, WITHDRAWALS_FILE, EMAIL_LOG_FILE];
for (const file of DATA_FILES) {
  if (!fs.existsSync(file)) {
    const seed = path.join(SEED_DATA_DIR, path.basename(file));
    if (DATA_DIR !== SEED_DATA_DIR && fs.existsSync(seed) && path.basename(file) === 'settings.json') fs.copyFileSync(seed, file);
    else fs.writeFileSync(file, file === SETTINGS_FILE ? '{}\n' : '[]\n', { mode: 0o600 });
  }
  try { fs.chmodSync(file, 0o600); } catch {}
}
if (!fs.existsSync(AUDIT_FILE)) fs.writeFileSync(AUDIT_FILE, '', { mode: 0o600 });

function createPasswordHash(password) {
  const salt = crypto.randomBytes(16);
  const keyLength = 64;
  const hash = crypto.scryptSync(String(password), salt, keyLength, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}$${keyLength}`;
}

function loadOrCreateSecret() {
  const configured = String(TOKEN_SECRET || '').trim();
  if (configured.length >= 32 && !/change|remplace/i.test(configured)) return configured;
  try {
    const stored = fs.readFileSync(GENERATED_SECRET_FILE, 'utf8').trim();
    if (stored.length >= 32) return stored;
  } catch {}
  const generated = crypto.randomBytes(48).toString('base64url');
  fs.writeFileSync(GENERATED_SECRET_FILE, `${generated}\n`, { mode: 0o600 });
  return generated;
}

function loadOrCreateAdminHash() {
  if (normalizeHash(ADMIN_PASSWORD_HASH_ENV)) return ADMIN_PASSWORD_HASH_ENV;
  if (ADMIN_PASSWORD_ENV.length >= 12) return createPasswordHash(ADMIN_PASSWORD_ENV);
  return '';
}

function initializeSecurityConfiguration() {
  TOKEN_SECRET = loadOrCreateSecret();
  ADMIN_PASSWORD_HASH = loadOrCreateAdminHash();
  if (PUBLIC_MODE && !process.env.TOKEN_SECRET) console.warn('⚠ TOKEN_SECRET absent : les sessions changeront après un redéploiement.');
  if (PUBLIC_MODE && !ADMIN_PASSWORD_HASH) console.warn('⚠ Administration désactivée : configurez ADMIN_PASSWORD (12 caractères minimum) ou ADMIN_PASSWORD_HASH.');
  if (PUBLIC_MODE && !STORAGE_ROOT) console.warn('⚠ Stockage persistant absent : attachez un Railway Volume ou configurez STORAGE_DIR avant les ventes publiques.');
}
initializeSecurityConfiguration();

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (error) { console.error(`Lecture impossible: ${path.basename(file)}`, error.message); return fallback; }
}
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function audit(req, action, details = {}) {
  const event = { at: new Date().toISOString(), action, ip: req ? clientIp(req) : 'server', userAgent: req ? String(req.headers?.['user-agent'] || '').slice(0,200) : 'server', ...details };
  try { fs.appendFileSync(AUDIT_FILE, `${JSON.stringify(event)}\n`, { mode: 0o600 }); } catch {}
}
function securityHeaders(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; script-src 'self' https://www.googletagmanager.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://www.google-analytics.com https://www.googletagmanager.com; connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://www.googletagmanager.com; manifest-src 'self'; worker-src 'self'");
  if (PUBLIC_MODE) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
}
function json(res, status, value, extraHeaders = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(JSON.stringify(value));
}
function parseBody(req, limit = 128 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    let settled = false;
    req.on('data', chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        reject(Object.assign(new Error('Payload trop volumineux.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(Object.assign(new Error('JSON invalide.'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
function clientIp(req) {
  if (TRUST_PROXY) return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  return req.socket.remoteAddress || 'unknown';
}
function rateLimit(req, res, name, max, windowMs) {
  const now = Date.now();
  const key = `${name}:${clientIp(req)}`;
  let bucket = rateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) bucket = { count: 0, resetAt: now + windowMs };
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  res.setHeader('X-RateLimit-Limit', String(max));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
  if (bucket.count > max) {
    res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
    json(res, 429, { error: 'Trop de tentatives. Réessayez plus tard.' });
    return false;
  }
  return true;
}
setInterval(() => {
  const now = Date.now();
  for (const [key, bucket] of rateBuckets) if (bucket.resetAt <= now) rateBuckets.delete(key);
}, 10 * 60 * 1000).unref();

function b64url(input) { return Buffer.from(input).toString('base64url'); }
function signSession(payload) {
  const data = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', TOKEN_SECRET || 'development-only-secret').update(data).digest('base64url');
  return `${data}.${sig}`;
}
function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET || 'development-only-secret').update(data).digest();
  let supplied;
  try { supplied = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
    return payload.role === 'admin' && payload.exp > Date.now() ? payload : null;
  } catch { return null; }
}

function signActionToken(payload) {
  const data=b64url(JSON.stringify(payload));
  const sig=crypto.createHmac('sha256',TOKEN_SECRET).update(`action:${data}`).digest('base64url');
  return `${data}.${sig}`;
}
function verifyActionToken(token, role) {
  if(!token||!token.includes('.'))return null;
  const [data,sig]=String(token).split('.');
  const expected=crypto.createHmac('sha256',TOKEN_SECRET).update(`action:${data}`).digest();
  let supplied;try{supplied=Buffer.from(sig,'base64url')}catch{return null}
  if(supplied.length!==expected.length||!crypto.timingSafeEqual(supplied,expected))return null;
  try{const payload=JSON.parse(Buffer.from(data,'base64url').toString('utf8'));return payload.role===role&&payload.exp>Date.now()?payload:null}catch{return null}
}
function htmlEscape(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function emailConfigured(){return Boolean(RESEND_API_KEY&&RESEND_FROM_EMAIL)}
function appendEmailLog(entry){
  try{
    const list=readJson(EMAIL_LOG_FILE,[]);
    list.unshift({at:new Date().toISOString(),...entry});
    writeJson(EMAIL_LOG_FILE,list.slice(0,250));
  }catch{}
}

function emailMoney(value){return `${Number(value||0).toFixed(2).replace('.',',')} €`}
function emailButton(label,url){
  if(!label||!url)return '';
  return `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 8px"><tr><td bgcolor="#3b2119" style="border-radius:11px"><a href="${htmlEscape(url)}" style="display:inline-block;padding:15px 24px;color:#ffffff;text-decoration:none;font-size:14px;line-height:18px;font-weight:800;letter-spacing:.1px">${htmlEscape(label)}</a></td></tr></table>`;
}
function emailPill(label){
  return `<span style="display:inline-block;margin:0 5px 6px 0;padding:7px 10px;border:1px solid #ead5bc;border-radius:999px;background:#fff8ef;color:#795027;font-size:10px;line-height:12px;font-weight:800;text-transform:uppercase;letter-spacing:.65px">${htmlEscape(label)}</span>`;
}
function emailInfoBox(title,text,tone='cream'){
  const palette=tone==='green'
    ? {bg:'#f1f7ed',border:'#d5e6cd',title:'#335f2b',text:'#53684e'}
    : tone==='warning'
      ? {bg:'#fff5e6',border:'#ead3ae',title:'#87561b',text:'#6f5a42'}
      : tone==='dark'
        ? {bg:'#3b2119',border:'#3b2119',title:'#ffffff',text:'#ead8cb'}
        : {bg:'#fff9f2',border:'#ead9c5',title:'#3b2119',text:'#6f5e55'};
  return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0"><tr><td style="padding:16px 17px;border:1px solid ${palette.border};border-radius:13px;background:${palette.bg}"><div style="margin-bottom:4px;color:${palette.title};font-size:13px;font-weight:800">${htmlEscape(title)}</div><div style="color:${palette.text};font-size:13px;line-height:20px">${text}</div></td></tr></table>`;
}
function emailShell({preheader='',title,eyebrow='LGY Boulangerie Pâtisserie',body='',buttonLabel='',buttonUrl='',topNote='',accent='gold'}) {
  const logo=`${APP_URL}/assets/logo-lgy.png`;
  const accentColor=accent==='green'?'#6d8a53':accent==='red'?'#a65343':'#b8752b';
  const legalUrl=`${APP_URL}/mentions-legales`,privacyUrl=`${APP_URL}/confidentialite`;
  return `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${htmlEscape(title)}</title>
<style>
@media only screen and (max-width:620px){
  .lgy-wrap{width:100%!important}
  .lgy-pad{padding-left:20px!important;padding-right:20px!important}
  .lgy-title{font-size:31px!important;line-height:34px!important}
  .lgy-two-col td{display:block!important;width:100%!important;padding-left:0!important;padding-right:0!important}
  .lgy-hide-mobile{display:none!important}
}
</style>
</head>
<body style="margin:0;padding:0;background:#f5ecdf;font-family:Arial,Helvetica,sans-serif;color:#34231d;-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${htmlEscape(preheader)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f5ecdf">
<tr><td align="center" style="padding:24px 10px 36px">
  <table class="lgy-wrap" role="presentation" width="640" cellspacing="0" cellpadding="0" border="0" style="width:640px;max-width:640px">
    <tr>
      <td style="padding:0 12px 10px;text-align:center;color:#8d725d;font-size:10px;line-height:14px;letter-spacing:1.4px;text-transform:uppercase;font-weight:700">
        ${htmlEscape(topNote||'Le Horps · Mayenne · Artisanat local')}
      </td>
    </tr>
    <tr>
      <td style="border-radius:22px 22px 0 0;background:#321b14;padding:26px 30px;text-align:center;border-bottom:3px solid ${accentColor}">
        <img src="${logo}" alt="LGY Boulangerie Pâtisserie" width="150" style="display:block;width:150px;max-width:150px;height:auto;margin:0 auto;border:0">
        <div style="margin-top:12px;color:#e5c194;font-size:10px;line-height:14px;letter-spacing:1.65px;text-transform:uppercase;font-weight:800">Boulangerie · Pâtisserie · Le Horps</div>
      </td>
    </tr>
    <tr>
      <td class="lgy-pad" bgcolor="#fffdfa" style="padding:34px 38px 32px;background:#fffdfa;border-left:1px solid #ead8c4;border-right:1px solid #ead8c4">
        <div style="display:inline-block;margin-bottom:10px;color:${accentColor};font-size:10px;line-height:13px;letter-spacing:1.45px;text-transform:uppercase;font-weight:900">${htmlEscape(eyebrow)}</div>
        <h1 class="lgy-title" style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;color:#3b2119;font-size:38px;line-height:41px;font-weight:700;letter-spacing:-.8px">${htmlEscape(title)}</h1>
        <div style="font-size:15px;line-height:24px;color:#625149">${body}</div>
        ${emailButton(buttonLabel,buttonUrl)}
      </td>
    </tr>
    <tr>
      <td class="lgy-pad" bgcolor="#fff8ef" style="padding:20px 38px;background:#fff8ef;border-left:1px solid #ead8c4;border-right:1px solid #ead8c4;border-top:1px solid #f0e3d4">
        <table class="lgy-two-col" role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td width="50%" valign="top" style="padding-right:10px">
              <div style="color:#b8752b;font-size:10px;font-weight:900;letter-spacing:1px;text-transform:uppercase">Circuit court</div>
              <div style="margin-top:4px;color:#6f5d52;font-size:12px;line-height:18px">Une démarche de proximité et moins d’intermédiaires.</div>
            </td>
            <td width="50%" valign="top" style="padding-left:10px">
              <div style="color:#b8752b;font-size:10px;font-weight:900;letter-spacing:1px;text-transform:uppercase">Produits locaux</div>
              <div style="margin-top:4px;color:#6f5d52;font-size:12px;line-height:18px">Le territoire et les savoir-faire locaux mis en avant.</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td class="lgy-pad" bgcolor="#321b14" style="padding:24px 38px;border-radius:0 0 22px 22px;background:#321b14;color:#d8c4b5">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr>
            <td style="color:#f8efe8;font-size:13px;line-height:20px;font-weight:800">LGY Boulangerie Pâtisserie</td>
          </tr>
          <tr>
            <td style="padding-top:4px;color:#c9b4a5;font-size:11px;line-height:18px">
              9 Rue des Moulins · 53640 Le Horps<br>
              <a href="tel:+33236027094" style="color:#edc38c;text-decoration:none">02 36 02 70 94</a>
              &nbsp;·&nbsp;
              <a href="mailto:${htmlEscape(RESEND_REPLY_TO||'contact@lgy.fr')}" style="color:#edc38c;text-decoration:none">${htmlEscape(RESEND_REPLY_TO||'contact@lgy.fr')}</a>
            </td>
          </tr>
          <tr>
            <td style="padding-top:14px;color:#9f8a7d;font-size:10px;line-height:16px">
              <a href="${legalUrl}" style="color:#bfa795;text-decoration:underline">Mentions légales</a>
              &nbsp;&nbsp;·&nbsp;&nbsp;
              <a href="${privacyUrl}" style="color:#bfa795;text-decoration:underline">Confidentialité</a>
            </td>
          </tr>
          <tr>
            <td style="padding-top:10px;color:#8f7b70;font-size:10px;line-height:15px">
              E-mail transactionnel envoyé automatiquement par LGY.fr. Merci de ne jamais communiquer votre mot de passe.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
}
async function sendTransactionalEmail({to,subject,html,text,kind='transactional',metadata={}}) {
  if(!emailConfigured()){appendEmailLog({kind,to,subject,status:'skipped',error:'Resend non configuré',...metadata});return {ok:false,skipped:true}}
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),9000);
  try{
    const payload={from:RESEND_FROM_EMAIL,to:[to],subject,html,text};
    if(RESEND_REPLY_TO)payload.reply_to=RESEND_REPLY_TO;
    const response=await fetch(`${RESEND_API_BASE}/emails`,{method:'POST',headers:{Authorization:`Bearer ${RESEND_API_KEY}`,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:controller.signal});
    const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{}
    if(!response.ok)throw new Error(data.message||data.error||`Resend HTTP ${response.status}`);
    appendEmailLog({kind,to,subject,status:'accepted',providerId:data.id||'',...metadata});
    return {ok:true,id:data.id||''};
  }catch(error){
    appendEmailLog({kind,to,subject,status:'failed',error:String(error.message||error).slice(0,300),...metadata});
    console.error(`E-mail ${kind} impossible:`,error.message);
    return {ok:false,error:error.message};
  }finally{clearTimeout(timer)}
}
function welcomeEmail(customer){
  const settings=getSettings();if(settings.emailWelcomeEnabled===false)return Promise.resolve({ok:false,skipped:true});
  const name=htmlEscape(customer.name||'');
  const body=`
    <p style="margin:0 0 16px">Bonjour <b style="color:#3b2119">${name}</b>,</p>
    <p style="margin:0 0 18px">${htmlEscape(settings.emailWelcomeText||'Votre compte client LGY est maintenant prêt.')}</p>
    ${emailInfoBox('Votre espace LGY est ouvert','Retrouvez vos commandes, vos adresses et vos informations personnelles depuis un seul espace.','cream')}
    <div style="margin-top:18px">
      ${emailPill('Commandes')}
      ${emailPill('Adresses')}
      ${emailPill('Paiement sécurisé')}
    </div>
    <p style="margin:18px 0 0;color:#806a5e">${htmlEscape(settings.emailFooterText||'Merci de soutenir notre fabrication artisanale, le circuit court et les produits locaux.')}</p>`;
  return sendTransactionalEmail({
    to:customer.email,kind:'welcome',subject:settings.emailWelcomeTitle||'Bienvenue chez LGY',
    text:`Bonjour ${customer.name||''},\n\nVotre compte LGY a bien été créé. Retrouvez vos commandes et vos adresses : ${APP_URL}/compte\n\nLGY Boulangerie Pâtisserie`,
    html:emailShell({preheader:'Votre compte LGY est prêt.',eyebrow:'Bienvenue dans votre espace',title:settings.emailWelcomeTitle||'Bienvenue chez LGY',body,buttonLabel:'Accéder à mon compte',buttonUrl:`${APP_URL}/compte`,accent:'gold'})
  });
}
function resetPasswordEmail(customer,token){
  if(getSettings().emailPasswordEnabled===false)return Promise.resolve({ok:false,skipped:true});
  const url=`${APP_URL}/mot-de-passe-oublie?token=${encodeURIComponent(token)}`;
  const body=`
    <p style="margin:0 0 16px">Bonjour <b style="color:#3b2119">${htmlEscape(customer.name||'')}</b>,</p>
    <p style="margin:0 0 18px">Une demande de réinitialisation du mot de passe de votre compte LGY vient d’être reçue.</p>
    ${emailInfoBox('Lien sécurisé valable 30 minutes','Ce lien est personnel et à usage unique. Après une réinitialisation réussie, il ne pourra plus être réutilisé.','warning')}
    <p style="margin:18px 0 0;color:#806a5e">Vous n’êtes pas à l’origine de cette demande ? Ignorez simplement cet e-mail : votre mot de passe actuel reste inchangé.</p>`;
  return sendTransactionalEmail({
    to:customer.email,kind:'password-reset',subject:'Réinitialiser votre mot de passe LGY',
    text:`Bonjour ${customer.name||''},\n\nUtilisez ce lien dans les 30 minutes pour choisir un nouveau mot de passe :\n${url}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.`,
    html:emailShell({preheader:'Lien sécurisé valable 30 minutes.',eyebrow:'Sécurité de votre compte',title:'Réinitialiser votre mot de passe',body,buttonLabel:'Choisir un nouveau mot de passe',buttonUrl:url,accent:'gold'})
  });
}
function passwordChangedEmail(customer){
  if(getSettings().emailPasswordEnabled===false)return Promise.resolve({ok:false,skipped:true});
  const body=`
    <p style="margin:0 0 16px">Bonjour <b style="color:#3b2119">${htmlEscape(customer.name||'')}</b>,</p>
    <p style="margin:0 0 18px">Le mot de passe de votre compte LGY vient d’être modifié.</p>
    ${emailInfoBox('Modification confirmée','Les anciennes sessions de connexion sont invalidées après une réinitialisation afin de mieux protéger votre compte.','green')}
    <p style="margin:18px 0 0"><b style="color:#3b2119">Vous n’êtes pas à l’origine de ce changement ?</b><br>Contactez immédiatement LGY afin que nous puissions vous aider à sécuriser votre compte.</p>`;
  return sendTransactionalEmail({
    to:customer.email,kind:'password-changed',subject:'Votre mot de passe LGY a été modifié',
    text:`Bonjour ${customer.name||''},\n\nLe mot de passe de votre compte LGY a été modifié. Si vous n'êtes pas à l'origine de ce changement, contactez immédiatement LGY.`,
    html:emailShell({preheader:'Confirmation de sécurité de votre compte.',eyebrow:'Sécurité du compte',title:'Mot de passe modifié',body,buttonLabel:'Ouvrir mon compte',buttonUrl:`${APP_URL}/compte`,accent:'green'})
  });
}
function orderConfirmationEmail(order){
  if(getSettings().emailOrderEnabled===false)return Promise.resolve({ok:false,skipped:true});
  const products=readJson(PRODUCTS_FILE,[]);
  const itemRows=(order.items||[]).map(i=>{
    const p=products.find(x=>x.id===i.productId),img=p?.image?`${APP_URL}${p.image}`:`${APP_URL}/assets/logo-lgy.png`;
    return `<tr>
      <td width="58" valign="top" style="padding:12px 10px 12px 0;border-bottom:1px solid #eee2d4">
        <img src="${htmlEscape(img)}" alt="" width="48" height="48" style="display:block;width:48px;height:48px;object-fit:cover;border-radius:10px;border:1px solid #ead9c5">
      </td>
      <td valign="middle" style="padding:12px 8px 12px 0;border-bottom:1px solid #eee2d4">
        <div style="color:#3b2119;font-size:13px;line-height:18px;font-weight:800">${Number(i.qty||1)} × ${htmlEscape(i.name)}</div>
        <div style="margin-top:3px;color:#8a7467;font-size:11px;line-height:16px">${htmlEscape(i.size||p?.unit||'')}</div>
      </td>
      <td width="90" align="right" valign="middle" style="padding:12px 0;border-bottom:1px solid #eee2d4;color:#3b2119;font-size:13px;font-weight:800">${emailMoney(i.lineTotal||i.unitPrice*i.qty||0)}</td>
    </tr>`;
  }).join('');
  const body=`
    <p style="margin:0 0 16px">Bonjour <b style="color:#3b2119">${htmlEscape(order.customer.name)}</b>,</p>
    <p style="margin:0 0 18px">Votre commande est bien enregistrée. Nous vous tiendrons informé lorsqu’elle avance.</p>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:20px 0;border:1px solid #ead9c5;border-radius:15px;background:#fffaf4">
      <tr><td style="padding:16px 18px 4px">
        <div style="color:#b8752b;font-size:9px;line-height:12px;text-transform:uppercase;letter-spacing:1.2px;font-weight:900">Commande</div>
        <div style="margin-top:3px;color:#3b2119;font-family:Georgia,serif;font-size:22px;font-weight:700">${htmlEscape(order.id)}</div>
      </td></tr>
      <tr><td style="padding:4px 18px 14px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">${itemRows}</table>
      </td></tr>
      <tr><td style="padding:0 18px 17px">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
          <tr><td style="padding-top:12px;color:#725f54;font-size:13px">Total</td><td align="right" style="padding-top:12px;color:#3b2119;font-size:18px;font-weight:900">${emailMoney(order.total)}</td></tr>
        </table>
      </td></tr>
    </table>
    ${emailInfoBox(order.fulfillment.method,`${htmlEscape(order.fulfillment.date||'')} · ${htmlEscape(order.fulfillment.slot||'')}${order.fulfillment.address?`<br>${htmlEscape(order.fulfillment.address)} ${htmlEscape(order.fulfillment.postalCode||'')} ${htmlEscape(order.fulfillment.city||'')}`:''}`,'cream')}
    <p style="margin:18px 0 0;color:#806a5e;font-size:13px">Conservez cet e-mail : votre numéro de commande est <b style="color:#3b2119">${htmlEscape(order.id)}</b>.</p>`;
  return sendTransactionalEmail({
    to:order.customer.email,kind:'order-confirmation',subject:`Commande ${order.id} confirmée`,
    metadata:{orderId:order.id},
    text:`Bonjour ${order.customer.name},\n\nVotre commande ${order.id} a bien été enregistrée. Total : ${emailMoney(order.total)}.\n${order.fulfillment.method} — ${order.fulfillment.date} — ${order.fulfillment.slot}`,
    html:emailShell({preheader:`Commande ${order.id} confirmée · ${emailMoney(order.total)}`,eyebrow:'Confirmation de commande',title:'Merci pour votre commande',body,buttonLabel:'Retour sur LGY.fr',buttonUrl:APP_URL,accent:'gold'})
  });
}
function orderStatusEmail(order){
  if(getSettings().emailStatusEnabled===false)return Promise.resolve({ok:false,skipped:true});
  const steps=['Commande reçue','Commande acceptée','En préparation',order.fulfillment?.method==='Livraison à domicile'?'En livraison':'Prête au retrait','Livrée / récupérée'];
  const index=order.status==='Annulée'?-1:Math.max(0,steps.indexOf(order.status));
  const timeline=order.status==='Annulée'
    ? emailInfoBox('Commande annulée','Cette commande est indiquée comme annulée. Si vous avez une question, répondez directement à cet e-mail.','warning')
    : `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0">${steps.map((step,i)=>{
        const done=i<=index,color=done?'#b8752b':'#d8c8b8',txt=done?'#3b2119':'#9a877a';
        return `<tr><td width="32" valign="top" style="padding:5px 0"><div style="width:22px;height:22px;border-radius:50%;background:${done?'#f2dfc6':'#f2ece5'};border:1px solid ${color};color:${color};font-size:11px;line-height:22px;text-align:center;font-weight:900">${i<index?'✓':i+1}</div></td><td valign="top" style="padding:6px 0 13px;color:${txt};font-size:13px;line-height:18px;font-weight:${i===index?'800':'600'}">${htmlEscape(step)}${i===index?'<div style="margin-top:2px;color:#b8752b;font-size:9px;letter-spacing:.8px;text-transform:uppercase">Étape actuelle</div>':''}</td></tr>`;
      }).join('')}</table>`;
  const body=`
    <p style="margin:0 0 16px">Bonjour <b style="color:#3b2119">${htmlEscape(order.customer.name)}</b>,</p>
    <p style="margin:0">La commande <b style="color:#3b2119">${htmlEscape(order.id)}</b> vient d’être mise à jour.</p>
    ${emailInfoBox('Nouveau statut',`<b style="font-size:16px">${htmlEscape(order.status)}</b>`,order.status==='Annulée'?'warning':'green')}
    ${timeline}
    <p style="margin:0;color:#806a5e;font-size:13px">Vous recevrez les prochaines informations importantes par e-mail.</p>`;
  return sendTransactionalEmail({
    to:order.customer.email,kind:'order-status',subject:`Votre commande ${order.id} : ${order.status}`,
    metadata:{orderId:order.id,status:order.status},
    text:`Bonjour ${order.customer.name},\n\nVotre commande ${order.id} est maintenant : ${order.status}.`,
    html:emailShell({preheader:`Commande ${order.id} · ${order.status}`,eyebrow:'Mise à jour de commande',title:'Votre commande avance',body,buttonLabel:'Voir la boutique',buttonUrl:`${APP_URL}/boutique`,accent:order.status==='Annulée'?'red':'green'})
  });
}
function testConfigurationEmail(to){
  const body=`
    <p style="margin:0 0 16px">Bonjour,</p>
    <p style="margin:0 0 18px">Ce message confirme que la configuration e-mail de LGY.fr fonctionne correctement.</p>
    ${emailInfoBox('Resend connecté','LGY.fr a réussi à transmettre cet e-mail transactionnel à Resend avec votre configuration actuelle.','green')}
    <div style="margin-top:18px">${emailPill('Logo LGY')}${emailPill('Responsive')}${emailPill('E-mails transactionnels')}</div>
    <p style="margin:18px 0 0;color:#806a5e">Vous pouvez maintenant utiliser les e-mails de bienvenue, de commande, de mise à jour et de réinitialisation de mot de passe.</p>`;
  return sendTransactionalEmail({
    to,kind:'test',subject:'Test e-mail LGY / Resend',
    text:'Votre configuration Resend pour LGY.fr fonctionne. Les e-mails transactionnels premium sont prêts.',
    html:emailShell({preheader:'Votre configuration LGY / Resend fonctionne.',eyebrow:'Test de configuration',title:'Vos e-mails LGY sont prêts',body,buttonLabel:'Ouvrir LGY.fr',buttonUrl:APP_URL,accent:'green'})
  });
}


function sumupConfigured(){return Boolean(SUMUP_API_KEY&&SUMUP_MERCHANT_CODE)}
async function sumupRequest(pathname,{method='GET',body}={}){
  if(!sumupConfigured())throw new Error('SumUp n’est pas configuré.');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(`${SUMUP_API_BASE}${pathname}`,{
      method,
      headers:{
        Authorization:`Bearer ${SUMUP_API_KEY}`,
        Accept:'application/problem+json, application/json',
        ...(body?{'Content-Type':'application/json'}:{})
      },
      body:body?JSON.stringify(body):undefined,
      signal:controller.signal
    });
    const raw=await response.text();let data={};try{data=raw?JSON.parse(raw):{}}catch{}
    if(!response.ok)throw new Error(data.detail||data.title||data.message||data.error||`SumUp HTTP ${response.status}`);
    return data;
  }finally{clearTimeout(timer)}
}
function sumupPaymentStatus(status){
  if(status==='PAID')return 'Payé';
  if(status==='FAILED')return 'Échec';
  return 'À régler';
}
function sumupReturnToken(orderId){
  return signActionToken({role:'sumup-return',orderId,exp:Date.now()+2*60*60*1000});
}
async function createSumUpCheckout(order,attempt=1){
  if(!sumupConfigured())throw new Error('Le paiement SumUp n’est pas encore configuré.');
  const returnToken=sumupReturnToken(order.id);
  const checkoutReference=`${order.id}-A${Math.max(1,Number(attempt)||1)}`.slice(0,90);
  const redirectUrl=`${APP_URL}/paiement/sumup/retour?commande=${encodeURIComponent(order.id)}&token=${encodeURIComponent(returnToken)}`;
  const payload={
    amount:Math.round(Number(order.total||0)*100)/100,
    currency:'EUR',
    checkout_reference:checkoutReference,
    merchant_code:SUMUP_MERCHANT_CODE,
    description:`Commande ${order.id} — LGY.fr`,
    return_url:`${APP_URL}/api/payments/sumup/webhook`,
    redirect_url:redirectUrl,
    hosted_checkout:{enabled:true}
  };
  const checkout=await sumupRequest('/v0.1/checkouts',{method:'POST',body:payload});
  if(!checkout?.id||!checkout?.hosted_checkout_url)throw new Error('SumUp n’a pas retourné de page de paiement.');
  return {checkout,payload};
}
async function reconcileSumUpCheckoutImpl(checkoutId){
  if(!checkoutId||!sumupConfigured())return null;
  const checkout=await sumupRequest(`/v0.1/checkouts/${encodeURIComponent(checkoutId)}`);
  const orders=readJson(ORDERS_FILE,[]);
  const index=orders.findIndex(o=>o.sumupCheckoutId===checkoutId);
  if(index<0)return {checkout,order:null};
  const order=orders[index];
  const amount=Math.round(Number(checkout.amount||0)*100)/100;
  const expected=Math.round(Number(order.total||0)*100)/100;
  const validReference=checkout.checkout_reference===order.sumupCheckoutReference;
  const validMerchant=!checkout.merchant_code||checkout.merchant_code===SUMUP_MERCHANT_CODE;
  const validAmount=Math.abs(amount-expected)<0.001;
  const validCurrency=checkout.currency==='EUR';
  if(!validReference||!validMerchant||!validAmount||!validCurrency){
    audit(null,'sumup.reconciliation.rejected',{orderId:order.id,checkoutId,validReference,validMerchant,validAmount,validCurrency});
    throw new Error('Les informations du paiement SumUp ne correspondent pas à la commande.');
  }
  const previousPayment=order.paymentStatus;
  order.sumupStatus=String(checkout.status||'PENDING');
  order.sumupLastCheckedAt=new Date().toISOString();
  order.paymentProvider='SumUp';
  order.paymentStatus=sumupPaymentStatus(order.sumupStatus);
  if(order.sumupStatus==='EXPIRED')order.paymentStatus='À régler';
  if(order.sumupStatus==='PAID'&&!order.paidAt)order.paidAt=new Date().toISOString();
  if(order.sumupStatus==='PAID'&&order.promoCode&&Number(order.discount||0)>0&&!order.promoRedeemedAt){
    const promos=readJson(PROMOS_FILE,[]),promo=promos.find(p=>normalizePromoCode(p.code)===normalizePromoCode(order.promoCode));
    if(promo){promo.uses=Number(promo.uses||0)+1;writeJson(PROMOS_FILE,promos)}
    order.promoRedeemedAt=new Date().toISOString();
  }
  orders[index]=order;writeJson(ORDERS_FILE,orders);
  audit(null,'sumup.reconciled',{orderId:order.id,checkoutId,status:order.sumupStatus,paymentStatus:order.paymentStatus});
  if(order.sumupStatus==='PAID'&&!order.paymentConfirmationEmailSentAt){
    const sent=await orderConfirmationEmail(order);
    if(sent?.ok){
      const fresh=readJson(ORDERS_FILE,[]),i=fresh.findIndex(o=>o.id===order.id);
      if(i>=0){fresh[i].paymentConfirmationEmailSentAt=new Date().toISOString();writeJson(ORDERS_FILE,fresh);Object.assign(order,fresh[i])}
    }
  }
  return {checkout,order,changed:previousPayment!==order.paymentStatus};
}
async function reconcileSumUpCheckout(checkoutId){
  if(sumupReconcileLocks.has(checkoutId))return sumupReconcileLocks.get(checkoutId);
  const task=reconcileSumUpCheckoutImpl(checkoutId).finally(()=>sumupReconcileLocks.delete(checkoutId));
  sumupReconcileLocks.set(checkoutId,task);return task;
}
async function ensureRetryableSumUpOrder(order){
  if(order.paymentStatus==='Payé')return {paid:true,order};
  if(order.sumupCheckoutId){
    try{
      const current=await reconcileSumUpCheckout(order.sumupCheckoutId);
      if(current?.order?.paymentStatus==='Payé')return {paid:true,order:current.order};
      if(current?.checkout?.status==='PENDING'&&order.sumupPaymentUrl)return {pending:true,order:current.order||order,paymentUrl:order.sumupPaymentUrl};
    }catch{}
  }
  return {paid:false,order};
}

function parseCookies(req) {
  const cookies = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0) cookies[part.slice(0,index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
  }
  return cookies;
}
function getAdminSession(req) { return verifySession(parseCookies(req).lgy_admin_session); }
function requireAdmin(req, res, csrf = false) {
  const session = getAdminSession(req);
  if (!session) { json(res, 401, { error: 'Session expirée ou non autorisée.' }); return null; }
  if (csrf && !constantTimeEqual(req.headers['x-csrf-token'], session.csrf)) {
    json(res, 403, { error: 'Protection CSRF : requête refusée.' });
    return null;
  }
  return session;
}
function sessionCookie(value, maxAge = 8 * 60 * 60) {
  return `lgy_admin_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${PUBLIC_MODE ? '; Secure' : ''}`;
}
function clearSessionCookie() { return `lgy_admin_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${PUBLIC_MODE ? '; Secure' : ''}`; }
function verifyCustomerSession(token) {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(data).digest();
  let supplied; try { supplied = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return null;
  try { const payload=JSON.parse(Buffer.from(data,'base64url').toString('utf8')); return payload.role==='customer'&&payload.exp>Date.now()?payload:null; } catch { return null; }
}
function getCustomerSession(req){ return verifyCustomerSession(parseCookies(req).lgy_customer_session); }
function customerCookie(value,maxAge=30*24*60*60){ return `lgy_customer_session=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${PUBLIC_MODE?'; Secure':''}`; }
function clearCustomerCookie(){ return `lgy_customer_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${PUBLIC_MODE?'; Secure':''}`; }
function requireCustomer(req,res,csrf=false){ const session=getCustomerSession(req); if(!session){json(res,401,{error:'Connectez-vous à votre compte.'});return null;} const customer=readJson(CUSTOMERS_FILE,[]).find(c=>c.id===session.customerId&&c.active!==false);if(!customer||Number(session.authVersion||1)!==Number(customer.authVersion||1)){json(res,401,{error:'Session expirée. Reconnectez-vous.'},{'Set-Cookie':clearCustomerCookie()});return null;} if(csrf&&!constantTimeEqual(req.headers['x-csrf-token'],session.csrf)){json(res,403,{error:'Protection CSRF : requête refusée.'});return null;} return session; }
function verifyStoredPassword(password, encoded){ const parsed=normalizeHash(encoded); if(!parsed)return false; const[,saltB64,hashB64,keyLenRaw]=parsed; const expected=Buffer.from(hashB64,'base64url'); const actual=crypto.scryptSync(String(password||''),Buffer.from(saltB64,'base64url'),Number(keyLenRaw)||64,{N:16384,r:8,p:1}); return actual.length===expected.length&&crypto.timingSafeEqual(actual,expected); }
function publicCustomer(c,orders=[]){ const own=orders.filter(o=>o.customerId===c.id||String(o.customer?.email||'').toLowerCase()===c.email); const paid=own.filter(o=>o.status!=='Annulée'&&o.paymentStatus==='Payé'); return {id:c.id,name:c.name,email:c.email,phone:c.phone||'',addresses:Array.isArray(c.addresses)?c.addresses:[],createdAt:c.createdAt,ordersCount:own.length,totalSpent:Math.round(paid.reduce((n,o)=>n+Number(o.total||0),0)*100)/100,loyaltyPoints:paid.reduce((n,o)=>n+Number(o.loyaltyPoints||0),0)}; }

function normalizeHash(value) {
  const parts = String(value || '').split('$');
  return parts.length === 4 && parts[0] === 'scrypt' ? parts : null;
}
function verifyPassword(password) {
  const parsed = normalizeHash(ADMIN_PASSWORD_HASH);
  if (parsed) {
    const [, saltB64, hashB64, keyLenRaw] = parsed;
    const keyLen = Number(keyLenRaw) || 64;
    const expected = Buffer.from(hashB64, 'base64url');
    const actual = crypto.scryptSync(String(password || ''), Buffer.from(saltB64, 'base64url'), keyLen, { N: 16384, r: 8, p: 1 });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  }
  return false;
}
function constantTimeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a || '')).digest();
  const right = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(left, right);
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i.test(String(value || '').trim()) && String(value).length <= 120; }
function cleanText(value, max) { return String(value || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0,max); }
function cleanMultiline(value,max){return String(value||'').replace(/\r/g,'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,' ').trim().slice(0,max);}
function safeId(value) { return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60); }
function validMoney(value, min = 0, max = 100000) { const n = Number(value); return Number.isFinite(n) && n >= min && n <= max; }
function validateProduct(p) {
  return p && cleanText(p.name,101).length > 0 && cleanText(p.name,101).length <= 100 && validMoney(p.price, 0.5, 10000) && cleanText(p.category,61).length <= 60;
}
function productFoodInfoReady(p){
  if(!cleanText(p.unit,101)||!cleanMultiline(p.allergens,1201))return false;
  if(p.prepacked!==false&&!cleanMultiline(p.ingredients,3001))return false;
  return true;
}

function sanitizeProduct(body, previous = {}) {
  const sizes = Array.isArray(body.sizes) ? body.sizes.slice(0,20).map(s => ({ label: cleanText(s.label,40) || 'Standard', extra: validMoney(s.extra,0,10000) ? Number(s.extra) : 0 })) : (previous.sizes || [{label:'Standard',extra:0}]);
  return {
    ...previous,
    name: cleanText(body.name,100), category: cleanText(body.category,60), description: cleanText(body.description,700), allergens: cleanMultiline(body.allergens,1200),
    ingredients: cleanMultiline(body.ingredients,3000), storageInstructions: cleanMultiline(body.storageInstructions,1000),
    nutrition: cleanMultiline(body.nutrition,2500), foodOperator: cleanText(body.foodOperator,240),
    origin: cleanText(body.origin,240), unit: cleanText(body.unit,100), price: Number(body.price),
    prepacked: body.prepacked !== false, localProduct: body.localProduct === true, shortCircuit: body.shortCircuit === true,
    withdrawalExcluded: body.withdrawalExcluded === true, withdrawalReason: cleanText(body.withdrawalReason,400),
    image: /^\/(assets|uploads)\/[a-zA-Z0-9._/-]+$/.test(String(body.image || '')) ? String(body.image) : '/assets/logo-lgy.webp',
    sizes, available: body.available !== false, visible: body.visible !== false, featured: body.featured === true
  };
}
function getProductCategories(){
  const categories=Array.isArray(getSettings().productCategories)?getSettings().productCategories:[];
  return categories.map(x=>cleanText(x,40)).filter(Boolean);
}
function isAllowedProductCategory(value){
  const category=cleanText(value,40).toLowerCase();
  return getProductCategories().some(x=>x.toLowerCase()===category);
}
function computeOrderItems(rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length < 1 || rawItems.length > 50) throw Object.assign(new Error('Panier invalide.'), { status: 400 });
  const products = readJson(PRODUCTS_FILE, []);
  return rawItems.map(item => {
    const product = products.find(p => p.id === item.productId && p.available);
    if (!product) throw Object.assign(new Error('Un produit du panier n’est plus disponible.'), { status: 409 });
    const size = (product.sizes || []).find(s => s.label === item.size) || { label: 'Standard', extra: 0 };
    const qty = Math.min(20, Math.max(1, Math.trunc(Number(item.qty) || 1)));
    const unitPrice = Math.round((Number(product.price) + Number(size.extra || 0)) * 100) / 100;
    return { productId: product.id, name: cleanText(product.name,100), image: product.image, size: cleanText(size.label,40), qty, message: cleanText(item.message,60), unitPrice };
  });
}
function normalizePromoCode(value) { return String(value || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0,30); }
function promoDiscount(promo, subtotal) {
  if (!promo || promo.active === false) return 0;
  const now = Date.now();
  if (promo.startsAt && new Date(promo.startsAt).getTime() > now) return 0;
  if (promo.endsAt && new Date(promo.endsAt).getTime() < now) return 0;
  if (Number(promo.minOrder || 0) > subtotal) return 0;
  if (Number(promo.maxUses || 0) > 0 && Number(promo.uses || 0) >= Number(promo.maxUses)) return 0;
  let discount = promo.type === 'fixed' ? Number(promo.value || 0) : subtotal * Number(promo.value || 0) / 100;
  if (Number(promo.maxDiscount || 0) > 0) discount = Math.min(discount, Number(promo.maxDiscount));
  return Math.max(0, Math.min(subtotal, Math.round(discount * 100) / 100));
}
function customerSummary(orders) {
  const map = new Map();
  for (const order of orders) {
    const email = String(order.customer?.email || '').trim().toLowerCase();
    const key = email || String(order.customer?.phone || '').trim() || order.id;
    if (!map.has(key)) map.set(key, { id: key, name: order.customer?.name || '', email: order.customer?.email || '', phone: order.customer?.phone || '', ordersCount: 0, totalSpent: 0, lastOrderAt: order.createdAt });
    const c = map.get(key); c.ordersCount += 1;
    if (order.status !== 'Annulée' && order.paymentStatus === 'Payé') c.totalSpent += Number(order.total || 0);
    if (new Date(order.createdAt) > new Date(c.lastOrderAt)) c.lastOrderAt = order.createdAt;
  }
  return [...map.values()].sort((a,b) => new Date(b.lastOrderAt)-new Date(a.lastOrderAt));
}

const DEFAULT_SETTINGS = {
  shopName: 'LGY Boulangerie Pâtisserie',
  heroTitle: 'Le goût de l’artisanat',
  heroAccent: 'Circuit court & produits locaux',
  heroImage: '', heroImageVisible: false,
  heroOverlay: 48, heroPosition: 'center', heroTextTheme: 'dark',
  homeServicesVisible: false, homeAboutVisible: false,
  legalNotice: '', termsText: '', privacyText: '', cookiesText: '',
  siren: '993 936 525', vatExempt: false, complaintsEmail: 'contact@lgy.fr',
  hostingEmail: 'team@railway.com', legalUpdatedAt: '2026-08-19',
  foodInfoNotice: 'Les informations alimentaires disponibles sur le site sont présentées avant la validation de la commande. Les informations figurant sur l’emballage remis ou livré complètent ces données, notamment la date de durabilité lorsqu’elle est applicable.',
  withdrawalNotice: 'Le droit de rétractation de 14 jours s’applique aux produits qui n’entrent pas dans une exception légale. Certains produits alimentaires susceptibles de se détériorer ou de se périmer rapidement, ainsi que certains produits personnalisés, peuvent en être exclus lorsqu’une exception prévue par la loi est applicable.',
  analyticsEnabled: true, analyticsMeasurementId: '', analyticsRetentionMonths: 2, analyticsConsentDays: 180,
  analyticsProvider: 'Google Analytics 4',
  businessLegalForm: 'SARL', businessCapital: '500 €', rneNumber: '993 936 525', rcsNumber: '993 936 525 RCS Laval',
  publicationDirector: '', hostingName: 'Railway Corporation', hostingAddress: '548 Market St PMB 68956, San Francisco, CA 94104, États-Unis', hostingPhone: '+1 415 707 7675',
  mediatorName: '', mediatorAddress: '', mediatorWebsite: '',
  allergenNotice: 'Les allergènes sont indiqués sur les fiches produits lorsqu’ils sont renseignés. Pour toute allergie ou intolérance, contactez la boulangerie avant de commander.',
  deliveryTerms: '', refundTerms: '',
  heroText: 'Des brioches et produits secs artisanaux préparés avec soin au Horps.',
  phone: '02 36 02 70 94', email: 'contact@lgy.fr', address: '9 Rue des Moulins, 53640 Le Horps, France',
  legalName: 'LECHARTIER', siret: '993 936 525 00019', vatNumber: '', invoiceFooter: 'Merci pour votre confiance.',
  thankYouTitle: 'Merci pour votre confiance',
  thankYouText: 'Nous vous remercions chaleureusement pour votre achat dans notre boulangerie. Nous sommes heureux de vous faire découvrir notre célèbre brioche Madeleine, faite maison avec des produits fermiers de Mayenne.',
  thankYouSignatureLabel: 'Signature de la boulangerie',
  emailWelcomeEnabled: true, emailOrderEnabled: true, emailStatusEnabled: true, emailPasswordEnabled: true,
  emailWelcomeTitle: 'Bienvenue chez LGY', emailWelcomeText: 'Votre compte client est prêt. Retrouvez vos commandes et vos adresses depuis votre espace personnel.',
  emailFooterText: 'Merci de soutenir notre fabrication artisanale, le circuit court et les produits locaux.',
  productCategories: ['Viennoiseries'],
  currency: 'EUR', minimumLeadDays: 1, minimumOrder: 0,
  pickupEnabled: true, deliveryEnabled: true, deliveryFee: 5, freeDeliveryFrom: 60,
  deliveryPostalCodes: ['53640'],
  slots: ['09:00 – 11:00','11:00 – 13:00','15:00 – 17:00','17:00 – 19:00'],
  closedWeekdays: [0], maxOrdersPerSlot: 12,
  announcement: '', loyaltyEnabled: true, pointsPerEuro: 1
};
function getSettings(){ return {...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE,{})}; }
function sanitizeSettings(body){
  const prev=getSettings();
  return {
    ...prev,
    shopName: cleanText(body.shopName ?? prev.shopName,100), heroTitle: cleanText(body.heroTitle ?? prev.heroTitle,140), heroAccent: cleanText(body.heroAccent ?? prev.heroAccent,140), heroText: cleanText(body.heroText ?? prev.heroText,400),
    heroImage: /^\/(assets|uploads)\/[a-zA-Z0-9._/-]+$/.test(String(body.heroImage||prev.heroImage||'')) ? String(body.heroImage||prev.heroImage) : (prev.heroImage||''),
    heroImageVisible: body.heroImageVisible === true,
    heroOverlay: Math.max(0,Math.min(85,Number(body.heroOverlay ?? prev.heroOverlay ?? 48))),
    heroPosition: ['left','center','right'].includes(String(body.heroPosition)) ? String(body.heroPosition) : (prev.heroPosition||'center'),
    heroTextTheme: ['dark','light'].includes(String(body.heroTextTheme)) ? String(body.heroTextTheme) : (prev.heroTextTheme||'dark'),
    homeServicesVisible: body.homeServicesVisible === true, homeAboutVisible: body.homeAboutVisible === true,
    legalNotice: cleanMultiline(body.legalNotice ?? prev.legalNotice,8000), termsText: cleanMultiline(body.termsText ?? prev.termsText,12000), privacyText: cleanMultiline(body.privacyText ?? prev.privacyText,12000), cookiesText: cleanMultiline(body.cookiesText ?? prev.cookiesText,8000),
    analyticsEnabled: body.analyticsEnabled === true,
    analyticsMeasurementId: /^G-[A-Z0-9]+$/i.test(String(body.analyticsMeasurementId||'')) ? String(body.analyticsMeasurementId).toUpperCase() : '',
    analyticsRetentionMonths: [2,14].includes(Number(body.analyticsRetentionMonths)) ? Number(body.analyticsRetentionMonths) : 2,
    analyticsConsentDays: Math.max(30,Math.min(395,Number(body.analyticsConsentDays||180))),
    analyticsProvider: 'Google Analytics 4',
    businessLegalForm: cleanText(body.businessLegalForm ?? prev.businessLegalForm,80), businessCapital: cleanText(body.businessCapital ?? prev.businessCapital,80),
    siren: cleanText(body.siren ?? prev.siren,30), vatExempt: body.vatExempt === true, complaintsEmail: validEmail(body.complaintsEmail ?? prev.complaintsEmail) ? String(body.complaintsEmail).trim().toLowerCase() : prev.complaintsEmail,
    rneNumber: cleanText(body.rneNumber ?? prev.rneNumber,80), rcsNumber: cleanText(body.rcsNumber ?? prev.rcsNumber,80),
    publicationDirector: cleanText(body.publicationDirector ?? prev.publicationDirector,120),
    hostingName: cleanText(body.hostingName ?? prev.hostingName,120), hostingAddress: cleanText(body.hostingAddress ?? prev.hostingAddress,240), hostingPhone: cleanText(body.hostingPhone ?? prev.hostingPhone,50),
    hostingEmail: validEmail(body.hostingEmail ?? prev.hostingEmail) ? String(body.hostingEmail).trim().toLowerCase() : prev.hostingEmail,
    mediatorName: cleanText(body.mediatorName ?? prev.mediatorName,160), mediatorAddress: cleanText(body.mediatorAddress ?? prev.mediatorAddress,240), mediatorWebsite: cleanText(body.mediatorWebsite ?? prev.mediatorWebsite,240),
    allergenNotice: cleanMultiline(body.allergenNotice ?? prev.allergenNotice,3000), deliveryTerms: cleanMultiline(body.deliveryTerms ?? prev.deliveryTerms,5000), refundTerms: cleanMultiline(body.refundTerms ?? prev.refundTerms,5000),
    foodInfoNotice: cleanMultiline(body.foodInfoNotice ?? prev.foodInfoNotice,4000), withdrawalNotice: cleanMultiline(body.withdrawalNotice ?? prev.withdrawalNotice,5000),
    phone: cleanText(body.phone ?? prev.phone,40), email: validEmail(body.email ?? prev.email) ? String(body.email).trim().toLowerCase() : prev.email, address: cleanText(body.address ?? prev.address,180),
    legalName: cleanText(body.legalName ?? prev.legalName,120), siret: cleanText(body.siret ?? prev.siret,30), vatNumber: cleanText(body.vatNumber ?? prev.vatNumber,40), invoiceFooter: cleanText(body.invoiceFooter ?? prev.invoiceFooter,300),
    thankYouTitle: cleanText(body.thankYouTitle ?? prev.thankYouTitle,140), thankYouText: cleanText(body.thankYouText ?? prev.thankYouText,1200), thankYouSignatureLabel: cleanText(body.thankYouSignatureLabel ?? prev.thankYouSignatureLabel,120),
    emailWelcomeEnabled: body.emailWelcomeEnabled !== false, emailOrderEnabled: body.emailOrderEnabled !== false, emailStatusEnabled: body.emailStatusEnabled !== false, emailPasswordEnabled: body.emailPasswordEnabled !== false,
    emailWelcomeTitle: cleanText(body.emailWelcomeTitle ?? prev.emailWelcomeTitle,140), emailWelcomeText: cleanText(body.emailWelcomeText ?? prev.emailWelcomeText,1000), emailFooterText: cleanText(body.emailFooterText ?? prev.emailFooterText,500),
    productCategories: Array.isArray(body.productCategories) ? [...new Map(body.productCategories.map(x=>cleanText(x,40)).filter(x=>x&&x.toLowerCase()!=='tous').slice(0,30).map(x=>[x.toLowerCase(),x])).values()] : prev.productCategories,
    minimumLeadDays: Math.max(0,Math.min(30,Math.trunc(Number(body.minimumLeadDays ?? prev.minimumLeadDays)))), minimumOrder: Math.max(0,Math.min(10000,Number(body.minimumOrder ?? prev.minimumOrder))),
    pickupEnabled: body.pickupEnabled !== false, deliveryEnabled: body.deliveryEnabled !== false, deliveryFee: Math.max(0,Math.min(500,Number(body.deliveryFee ?? prev.deliveryFee))), freeDeliveryFrom: Math.max(0,Math.min(10000,Number(body.freeDeliveryFrom ?? prev.freeDeliveryFrom))),
    deliveryPostalCodes: Array.isArray(body.deliveryPostalCodes)?body.deliveryPostalCodes.map(x=>cleanText(x,12)).filter(Boolean).slice(0,100):prev.deliveryPostalCodes,
    slots: Array.isArray(body.slots)?body.slots.map(x=>cleanText(x,50)).filter(Boolean).slice(0,20):prev.slots, closedWeekdays:Array.isArray(body.closedWeekdays)?body.closedWeekdays.map(Number).filter(x=>Number.isInteger(x)&&x>=0&&x<=6):prev.closedWeekdays,
    maxOrdersPerSlot: Math.max(1,Math.min(500,Math.trunc(Number(body.maxOrdersPerSlot ?? prev.maxOrdersPerSlot)))), announcement: cleanText(body.announcement ?? prev.announcement,160), loyaltyEnabled: body.loyaltyEnabled !== false, pointsPerEuro: Math.max(0,Math.min(100,Number(body.pointsPerEuro ?? prev.pointsPerEuro)))
  };
}
function parisDateString(offsetDays=0){ const d=new Date(Date.now()+offsetDays*86400000); return new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(d); }

function contentType(file) {
  const ext = path.extname(file).toLowerCase();
  return ({'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.svg':'image/svg+xml','.webp':'image/webp','.ico':'image/x-icon','.webmanifest':'application/manifest+json'}[ext] || 'application/octet-stream');
}
function pageMeta(pathname){
  const map={'/':['LGY.fr — Boulangerie Pâtisserie au Horps','Brioches et produits secs artisanaux, circuit court et produits locaux au Horps.'],'/boutique':['Notre boutique — LGY.fr','Brioches et produits secs artisanaux, avec mise en avant du circuit court et des produits locaux.'],'/commande':['Commander — LGY.fr','Finalisez votre commande LGY en retrait ou en livraison.'],'/compte':['Mon compte — LGY.fr','Retrouvez vos commandes et vos informations client LGY.'],'/mot-de-passe-oublie':['Mot de passe oublié — LGY.fr','Réinitialisez le mot de passe de votre compte LGY en toute sécurité.'],'/paiement/sumup/retour':['Paiement SumUp — LGY.fr','Vérification de votre paiement SumUp.'],'/mentions-legales':['Mentions légales — LGY.fr','Mentions légales de LGY.fr.'],'/cgv':['Conditions générales de vente — LGY.fr','Conditions générales de vente de LGY.fr.'],'/confidentialite':['Politique de confidentialité — LGY.fr','Politique de confidentialité de LGY.fr.'],'/cookies':['Cookies — LGY.fr','Informations sur les cookies de LGY.fr.'],'/retractation':['Rétractation — LGY.fr','Exercer un droit de rétractation en ligne lorsque celui-ci est applicable.'],'/informations-alimentaires':['Informations alimentaires — LGY.fr','Informations sur les ingrédients, allergènes et l’information alimentaire des produits LGY.']};
  return map[pathname]||[pathname.startsWith('/produit/')?'Produit — LGY.fr':'LGY.fr — Boulangerie Pâtisserie','LGY Boulangerie Pâtisserie au Horps.'];
}
function serveStatic(req, res, pathname) {
  if(pathname.startsWith('/uploads/')){
    const relative=pathname.slice('/uploads/'.length);
    if(!relative||relative.includes('..')||relative.includes('\\'))return false;
    const file=path.resolve(UPLOADS_DIR,relative),root=path.resolve(UPLOADS_DIR);
    if(!file.startsWith(`${root}${path.sep}`)||!fs.existsSync(file)||!fs.statSync(file).isFile())return false;
    res.writeHead(200,{'Content-Type':contentType(file),'Cache-Control':'public, max-age=86400','Vary':'Accept-Encoding'});
    fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);return true;
  }
  const requested = pathname === '/' ? '/index.html' : pathname;
  let file = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`) && file !== path.join(PUBLIC_DIR,'index.html')) return false;
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(PUBLIC_DIR, 'index.html');
  if(file.endsWith('index.html')){
    const [title,description]=pageMeta(pathname),privatePaths=['/admin','/compte','/commande','/panier','/mot-de-passe-oublie','/paiement'];
    const noindex=privatePaths.some(p=>pathname===p||pathname.startsWith(`${p}/`));
    let html=fs.readFileSync(file,'utf8').replace(/<title>.*?<\/title>/,`<title>${title}</title>`).replace(/<meta name="description" content="[^"]*"\s*\/>/,`<meta name="description" content="${description}" />`);
    if(noindex)html=html.replace('</head>','  <meta name="robots" content="noindex,nofollow" />\n</head>');
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-cache','Vary':'Accept-Encoding'});res.end(html);return true;
  }
  const base=path.basename(file),appShell=new Set(['app.js','styles.css','sw.js','manifest.webmanifest']);
  res.writeHead(200,{'Content-Type':contentType(file),'Cache-Control':appShell.has(base)?'no-cache':'public, max-age=86400','Vary':'Accept-Encoding'});
  fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res);return true;
}
function requestHost(req) {
  const forwarded = TRUST_PROXY ? String(req.headers['x-forwarded-host'] || '').split(',')[0].trim() : '';
  return (forwarded || String(req.headers.host || '')).trim().toLowerCase();
}
function hostnameOnly(value) {
  try { return new URL(`http://${value}`).hostname.toLowerCase(); }
  catch { return String(value || '').split(':')[0].trim().toLowerCase(); }
}
function isAllowedHost(host) {
  if (!host) return false;
  const hostname = hostnameOnly(host);
  if (ALLOWED_HOSTS.has(host) || ALLOWED_HOSTS.has(hostname)) return true;
  if (hostname.endsWith('.up.railway.app')) return true;
  for (const rule of ALLOWED_HOSTS) {
    if (rule.startsWith('*.') && hostname.endsWith(rule.slice(1))) return true;
  }
  return false;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host.toLowerCase() === requestHost(req); } catch { return false; }
}

const server = http.createServer(async (req, res) => {
  securityHeaders(req, res);

  // Railway effectue le healthcheck avec un nom d'hôte interne qui ne doit pas
  // être soumis au filtrage des domaines publics. Répondre avant le contrôle Host.
  const rawPathname = String(req.url || '/').split('?')[0];
  if (rawPathname === '/api/health' && ['GET', 'HEAD'].includes(req.method)) {
    if (req.method === 'HEAD') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end();
    }
    return json(res, 200, { ok: true, name: 'LGY.fr', status: 'healthy' });
  }

  if (rawPathname === '/api/ready' && ['GET', 'HEAD'].includes(req.method)) {
    const checks = {
      tokenSecret: !PUBLIC_MODE || String(process.env.TOKEN_SECRET || '').trim().length >= 32,
      adminCredentials: !PUBLIC_MODE || Boolean(ADMIN_PASSWORD_HASH),
      persistentStorage: !PUBLIC_MODE || Boolean(STORAGE_ROOT),
      sumup: !PUBLIC_MODE || sumupConfigured(),
      resend: !PUBLIC_MODE || emailConfigured(),
      appUrlHttps: !PUBLIC_MODE || /^https:\/\//i.test(APP_URL)
    };
    const ok=Object.values(checks).every(Boolean);
    if(req.method==='HEAD'){res.writeHead(ok?200:503,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});return res.end()}
    return json(res,ok?200:503,{ok,name:'LGY.fr',status:ok?'ready':'configuration_required',checks});
  }

  const host = requestHost(req);
  if (PUBLIC_MODE && !isAllowedHost(host)) {
    audit(req, 'blocked_host', { host });
    return json(res, 400, { error: 'Hôte non autorisé.' });
  }
  if (MUTATING_METHODS.has(req.method) && !sameOrigin(req)) return json(res, 403, { error: 'Origine non autorisée.' });
  const url = new URL(req.url, `http://${host || 'localhost'}`);
  const pathname = url.pathname;
  try {

    if (pathname === '/api/account/register' && req.method === 'POST') {
      if(!rateLimit(req,res,'customer-register',8,60*60*1000))return;
      const body=await parseBody(req,16*1024), email=String(body.email||'').trim().toLowerCase(), name=cleanText(body.name,80), phone=cleanText(body.phone,30), password=String(body.password||'');
      if(!name||!validEmail(email)||password.length<10||password.length>200||body.privacyAccepted!==true)return json(res,400,{error:'Nom, e-mail, mot de passe de 10 caractères minimum et acceptation de la confidentialité requis.'});
      const customers=readJson(CUSTOMERS_FILE,[]); if(customers.some(c=>c.email===email))return json(res,409,{error:'Un compte existe déjà avec cet e-mail.'});
      const customer={id:crypto.randomUUID(),name,email,phone,passwordHash:createPasswordHash(password),addresses:[],authVersion:1,passwordResetVersion:0,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),active:true}; customers.push(customer);writeJson(CUSTOMERS_FILE,customers);
      const csrf=crypto.randomBytes(24).toString('base64url'),token=signSession({role:'customer',customerId:customer.id,csrf,authVersion:Number(customer.authVersion||1),exp:Date.now()+30*24*60*60*1000}); audit(req,'customer.registered',{customerId:customer.id}); void welcomeEmail(customer);
      return json(res,201,{authenticated:true,csrf,customer:publicCustomer(customer,[])},{'Set-Cookie':customerCookie(token)});
    }
    if (pathname === '/api/account/password-reset/request' && req.method === 'POST') {
      if(!rateLimit(req,res,'password-reset-request',5,60*60*1000))return;
      const body=await parseBody(req,8*1024),email=String(body.email||'').trim().toLowerCase(),customer=readJson(CUSTOMERS_FILE,[]).find(c=>c.email===email&&c.active!==false);
      if(customer){
        const token=signActionToken({role:'password-reset',customerId:customer.id,email:customer.email,version:Number(customer.passwordResetVersion||0),exp:Date.now()+30*60*1000});
        audit(req,'customer.password.reset.requested',{customerId:customer.id});
        void resetPasswordEmail(customer,token);
      }
      return json(res,200,{ok:true,message:'Si un compte correspond à cette adresse, un e-mail de réinitialisation va être envoyé.'});
    }
    if (pathname === '/api/account/password-reset/confirm' && req.method === 'POST') {
      if(!rateLimit(req,res,'password-reset-confirm',10,60*60*1000))return;
      const body=await parseBody(req,12*1024),token=verifyActionToken(body.token,'password-reset'),password=String(body.password||'');
      if(!token||password.length<10||password.length>200)return json(res,400,{error:'Lien invalide ou expiré, ou mot de passe trop court.'});
      const customers=readJson(CUSTOMERS_FILE,[]),i=customers.findIndex(c=>c.id===token.customerId&&c.email===token.email&&c.active!==false);
      if(i<0||Number(customers[i].passwordResetVersion||0)!==Number(token.version))return json(res,400,{error:'Ce lien n’est plus valide. Demandez un nouveau lien.'});
      customers[i].passwordHash=createPasswordHash(password);customers[i].passwordResetVersion=Number(customers[i].passwordResetVersion||0)+1;customers[i].authVersion=Number(customers[i].authVersion||1)+1;customers[i].updatedAt=new Date().toISOString();writeJson(CUSTOMERS_FILE,customers);
      audit(req,'customer.password.reset.completed',{customerId:customers[i].id});void passwordChangedEmail(customers[i]);
      return json(res,200,{ok:true,message:'Mot de passe modifié. Vous pouvez maintenant vous connecter.'},{'Set-Cookie':clearCustomerCookie()});
    }
    if (pathname === '/api/account/login' && req.method === 'POST') {
      if(!rateLimit(req,res,'customer-login',10,15*60*1000))return;
      const body=await parseBody(req,8*1024),email=String(body.email||'').trim().toLowerCase(),customers=readJson(CUSTOMERS_FILE,[]),customer=customers.find(c=>c.email===email&&c.active!==false);
      if(!customer||!verifyStoredPassword(body.password,customer.passwordHash)){audit(req,'customer.login.failed',{email:cleanText(email,120)});return json(res,401,{error:'E-mail ou mot de passe incorrect.'});}
      const csrf=crypto.randomBytes(24).toString('base64url'),token=signSession({role:'customer',customerId:customer.id,csrf,authVersion:Number(customer.authVersion||1),exp:Date.now()+30*24*60*60*1000}); audit(req,'customer.login.success',{customerId:customer.id});
      return json(res,200,{authenticated:true,csrf,customer:publicCustomer(customer,readJson(ORDERS_FILE,[]))},{'Set-Cookie':customerCookie(token)});
    }
    if (pathname === '/api/account/session' && req.method === 'GET') { const session=requireCustomer(req,res);if(!session)return;const customer=readJson(CUSTOMERS_FILE,[]).find(c=>c.id===session.customerId&&c.active!==false);if(!customer)return json(res,401,{error:'Compte introuvable.'},{'Set-Cookie':clearCustomerCookie()});return json(res,200,{authenticated:true,csrf:session.csrf,customer:publicCustomer(customer,readJson(ORDERS_FILE,[]))}); }
    if (pathname === '/api/account/logout' && req.method === 'POST') { const session=requireCustomer(req,res,true);if(!session)return;audit(req,'customer.logout',{customerId:session.customerId});return json(res,200,{ok:true},{'Set-Cookie':clearCustomerCookie()}); }
    if (pathname === '/api/account/profile' && req.method === 'PUT') { const session=requireCustomer(req,res,true);if(!session)return;const body=await parseBody(req,16*1024),customers=readJson(CUSTOMERS_FILE,[]),i=customers.findIndex(c=>c.id===session.customerId);if(i<0)return json(res,404,{error:'Compte introuvable.'});const email=String(body.email||customers[i].email).trim().toLowerCase();if(!validEmail(email)||customers.some((c,j)=>j!==i&&c.email===email))return json(res,400,{error:'Adresse e-mail invalide ou déjà utilisée.'});customers[i]={...customers[i],name:cleanText(body.name,80)||customers[i].name,email,phone:cleanText(body.phone,30),updatedAt:new Date().toISOString()};writeJson(CUSTOMERS_FILE,customers);return json(res,200,{customer:publicCustomer(customers[i],readJson(ORDERS_FILE,[]))}); }
    if (pathname === '/api/account/password' && req.method === 'PUT') { const session=requireCustomer(req,res,true);if(!session)return;const body=await parseBody(req,8*1024),customers=readJson(CUSTOMERS_FILE,[]),i=customers.findIndex(c=>c.id===session.customerId);if(i<0)return json(res,404,{error:'Compte introuvable.'});if(!verifyStoredPassword(body.currentPassword,customers[i].passwordHash)||String(body.newPassword||'').length<10)return json(res,400,{error:'Mot de passe actuel incorrect ou nouveau mot de passe trop court.'});customers[i].passwordHash=createPasswordHash(body.newPassword);customers[i].authVersion=Number(customers[i].authVersion||1)+1;customers[i].passwordResetVersion=Number(customers[i].passwordResetVersion||0)+1;customers[i].updatedAt=new Date().toISOString();writeJson(CUSTOMERS_FILE,customers);audit(req,'customer.password.changed',{customerId:session.customerId});void passwordChangedEmail(customers[i]);return json(res,200,{ok:true,relogin:true},{'Set-Cookie':clearCustomerCookie()}); }
    if (pathname === '/api/account/addresses' && req.method === 'POST') { const session=requireCustomer(req,res,true);if(!session)return;const body=await parseBody(req,16*1024),customers=readJson(CUSTOMERS_FILE,[]),i=customers.findIndex(c=>c.id===session.customerId);if(i<0)return json(res,404,{error:'Compte introuvable.'});const address={id:crypto.randomUUID(),label:cleanText(body.label,40)||'Adresse',address:cleanText(body.address,160),postalCode:cleanText(body.postalCode,12),city:cleanText(body.city,80)};if(!address.address||!address.postalCode||!address.city)return json(res,400,{error:'Adresse incomplète.'});customers[i].addresses=[...(customers[i].addresses||[]),address].slice(-10);customers[i].updatedAt=new Date().toISOString();writeJson(CUSTOMERS_FILE,customers);return json(res,201,address); }
    if (/^\/api\/account\/addresses\/[^/]+$/.test(pathname) && req.method === 'DELETE') { const session=requireCustomer(req,res,true);if(!session)return;const id=decodeURIComponent(pathname.split('/').pop()),customers=readJson(CUSTOMERS_FILE,[]),i=customers.findIndex(c=>c.id===session.customerId);if(i<0)return json(res,404,{error:'Compte introuvable.'});customers[i].addresses=(customers[i].addresses||[]).filter(a=>a.id!==id);writeJson(CUSTOMERS_FILE,customers);return json(res,200,{ok:true}); }
    if (pathname === '/api/account/orders' && req.method === 'GET') { const session=requireCustomer(req,res);if(!session)return;const customer=readJson(CUSTOMERS_FILE,[]).find(c=>c.id===session.customerId);if(!customer)return json(res,404,{error:'Compte introuvable.'});const orders=readJson(ORDERS_FILE,[]).filter(o=>o.customerId===customer.id||String(o.customer?.email||'').toLowerCase()===customer.email).map(o=>({id:o.id,status:o.status,paymentStatus:o.paymentStatus,createdAt:o.createdAt,fulfillment:o.fulfillment,total:o.total,items:o.items}));return json(res,200,orders); }
    if (pathname === '/api/products' && req.method === 'GET') return json(res, 200, readJson(PRODUCTS_FILE, []).filter(p => p.visible !== false));
    if (pathname === '/api/settings' && req.method === 'GET') return json(res, 200, getSettings());
    if (pathname === '/api/promos/validate' && req.method === 'POST') {
      if (!rateLimit(req, res, 'promo-check', 30, 10 * 60 * 1000)) return;
      const body = await parseBody(req, 16 * 1024);
      const code = normalizePromoCode(body.code);
      const subtotal = Math.max(0, Math.min(100000, Number(body.subtotal || 0)));
      const promo = readJson(PROMOS_FILE, []).find(p => normalizePromoCode(p.code) === code);
      const discount = promoDiscount(promo, subtotal);
      if (!promo || discount <= 0) return json(res, 404, { error: 'Code promo invalide, expiré ou non applicable.' });
      return json(res, 200, { code: promo.code, label: promo.label || promo.code, discount });
    }
    if (pathname === '/api/payments/sumup/config' && req.method === 'GET') {
      return json(res,200,{provider:'SumUp',configured:sumupConfigured()});
    }
    if (pathname === '/api/payments/sumup/webhook' && req.method === 'POST') {
      let body={};try{body=await parseBody(req,8*1024)}catch{}
      const eventType=cleanText(body.event_type,80),checkoutId=cleanText(body.id,120);
      if(eventType&&eventType!=='CHECKOUT_STATUS_CHANGED'){res.writeHead(204,{'Cache-Control':'no-store'});return res.end()}
      if(!checkoutId){res.writeHead(204,{'Cache-Control':'no-store'});return res.end()}
      try{await reconcileSumUpCheckout(checkoutId);res.writeHead(204,{'Cache-Control':'no-store'});return res.end()}
      catch(error){console.error('Webhook SumUp:',error.message);return json(res,503,{error:'Vérification SumUp temporairement impossible.'})}
    }
    if (pathname === '/api/payments/sumup/verify' && req.method === 'GET') {
      const orderId=cleanText(url.searchParams.get('orderId'),80),token=String(url.searchParams.get('token')||''),payload=verifyActionToken(token,'sumup-return');
      if(!payload||payload.orderId!==orderId)return json(res,403,{error:'Lien de retour SumUp invalide ou expiré.'});
      const order=readJson(ORDERS_FILE,[]).find(o=>o.id===orderId);
      if(!order||!order.sumupCheckoutId)return json(res,404,{error:'Commande ou paiement introuvable.'});
      try{
        const reconciled=await reconcileSumUpCheckout(order.sumupCheckoutId),fresh=reconciled?.order||order;
        return json(res,200,{id:fresh.id,paymentProvider:'SumUp',paymentStatus:fresh.paymentStatus,sumupStatus:fresh.sumupStatus||'PENDING',orderStatus:fresh.status,total:fresh.total,trackingToken:fresh.trackingToken,canRetry:fresh.paymentStatus!=='Payé'&&['FAILED','EXPIRED'].includes(fresh.sumupStatus||'')});
      }catch(error){return json(res,502,{error:`Vérification SumUp impossible : ${cleanText(error.message,240)}`})}
    }
    if (pathname === '/api/payments/sumup/retry' && req.method === 'POST') {
      if(!rateLimit(req,res,'sumup-retry',6,60*60*1000))return;
      const body=await parseBody(req,8*1024),orderId=cleanText(body.orderId,80),trackingToken=cleanText(body.trackingToken,120);
      const orders=readJson(ORDERS_FILE,[]),index=orders.findIndex(o=>o.id===orderId&&o.trackingToken===trackingToken);
      if(index<0)return json(res,404,{error:'Commande introuvable.'});
      const retry=await ensureRetryableSumUpOrder(orders[index]);
      if(retry.paid)return json(res,200,{paid:true,paymentStatus:'Payé'});
      if(retry.pending&&retry.paymentUrl)return json(res,200,{paid:false,paymentUrl:retry.paymentUrl,reused:true});
      try{
        const freshOrders=readJson(ORDERS_FILE,[]),i=freshOrders.findIndex(o=>o.id===orderId),order=freshOrders[i],attempt=Number(order.sumupAttempt||1)+1,{checkout}=await createSumUpCheckout(order,attempt);
        order.sumupAttempt=attempt;order.sumupCheckoutId=checkout.id;order.sumupCheckoutReference=checkout.checkout_reference;order.sumupPaymentUrl=checkout.hosted_checkout_url;order.sumupStatus=checkout.status||'PENDING';order.sumupCreatedAt=checkout.date||new Date().toISOString();order.paymentProvider='SumUp';order.paymentStatus='À régler';
        freshOrders[i]=order;writeJson(ORDERS_FILE,freshOrders);audit(req,'sumup.retry.created',{orderId,checkoutId:checkout.id,attempt});
        return json(res,201,{paid:false,paymentUrl:order.sumupPaymentUrl,checkoutId:order.sumupCheckoutId});
      }catch(error){return json(res,502,{error:`Impossible de relancer SumUp : ${cleanText(error.message,240)}`})}
    }
    if (pathname === '/api/orders' && req.method === 'POST') {
      if(!sumupConfigured())return json(res,503,{error:'Le paiement SumUp est temporairement indisponible. Réessayez plus tard.'});
      if (!rateLimit(req, res, 'order-create', 10, 60 * 60 * 1000)) return;
      const body = await parseBody(req, 64 * 1024);
      if (!cleanText(body.customer?.name,80) || !validEmail(body.customer?.email) || !cleanText(body.customer?.phone,30)) return json(res, 400, { error: 'Coordonnées client invalides.' });
      const settings=getSettings();
      const method = body.fulfillment?.method === 'Livraison à domicile' ? 'Livraison à domicile' : 'Retrait en boutique';
      if(method==='Livraison à domicile'&&!settings.deliveryEnabled)return json(res,400,{error:'La livraison est actuellement désactivée.'});
      if(method==='Retrait en boutique'&&!settings.pickupEnabled)return json(res,400,{error:'Le retrait est actuellement désactivé.'});
      const requestedDate = String(body.fulfillment?.date || '');
      const minDate=parisDateString(settings.minimumLeadDays);
      const orderDate = new Date(`${requestedDate}T12:00:00`);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) || !Number.isFinite(orderDate.getTime()) || requestedDate < minDate || settings.closedWeekdays.includes(orderDate.getDay())) return json(res, 400, { error: 'Date indisponible.' });
      const slot=cleanText(body.fulfillment?.slot,50);
      if(!settings.slots.includes(slot))return json(res,400,{error:'Créneau invalide.'});
      const existing=readJson(ORDERS_FILE,[]).filter(o=>o.status!=='Annulée'&&o.fulfillment?.date===requestedDate&&o.fulfillment?.slot===slot).length;
      if(existing>=settings.maxOrdersPerSlot)return json(res,409,{error:'Ce créneau est complet.'});
      if (method === 'Livraison à domicile' && !cleanText(body.fulfillment?.address,160)) return json(res, 400, { error: 'Adresse de livraison obligatoire.' });
      if(method==='Livraison à domicile'&&settings.deliveryPostalCodes.length&&!settings.deliveryPostalCodes.includes(cleanText(body.fulfillment?.postalCode,12)))return json(res,400,{error:'Cette zone de livraison n’est pas desservie.'});
      const items = computeOrderItems(body.items);
      const subtotal = Math.round(items.reduce((sum, item) => sum + item.unitPrice * item.qty, 0) * 100) / 100;
      const promos = readJson(PROMOS_FILE, []);
      const promoCode = normalizePromoCode(body.promoCode);
      const promo = promoCode ? promos.find(p => normalizePromoCode(p.code) === promoCode) : null;
      const discount = promoDiscount(promo, subtotal);
      if (promoCode && (!promo || discount <= 0)) return json(res, 400, { error: 'Le code promo n’est plus valide.' });
      if(subtotal < Number(settings.minimumOrder||0)) return json(res,400,{error:`Commande minimum : ${settings.minimumOrder} €.`});
      const deliveryFee = method==='Livraison à domicile' && subtotal-discount < Number(settings.freeDeliveryFrom||0) ? Number(settings.deliveryFee||0) : 0;
      const total = Math.max(0, Math.round((subtotal - discount + deliveryFee) * 100) / 100);
      const orders = readJson(ORDERS_FILE, []);
      const idempotencyKey=cleanText(req.headers['idempotency-key']||body.idempotencyKey,100);
      if(idempotencyKey){const prior=orders.find(o=>o.idempotencyKey===idempotencyKey);if(prior)return json(res,200,{id:prior.id,status:prior.status,total:prior.total,createdAt:prior.createdAt,trackingToken:prior.trackingToken,paymentProvider:prior.paymentProvider||'SumUp',paymentStatus:prior.paymentStatus,paymentUrl:prior.sumupPaymentUrl||''});}
      const customerSession=getCustomerSession(req); const account=customerSession?readJson(CUSTOMERS_FILE,[]).find(c=>c.id===customerSession.customerId&&c.active!==false):null;
      const order = {
        id: `LGY-${new Date().getFullYear()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
        status: 'Commande reçue', createdAt: new Date().toISOString(), customerId: account?.id || '',
        customer: { name: account?.name || cleanText(body.customer.name,80), email: account?.email || String(body.customer.email).trim().toLowerCase(), phone: account?.phone || cleanText(body.customer.phone,30) },
        fulfillment: { method, date: requestedDate, slot, address: cleanText(body.fulfillment?.address,160), postalCode: cleanText(body.fulfillment?.postalCode,12), city: cleanText(body.fulfillment?.city,80) },
        note: cleanText(body.note,500), items, subtotal, promoCode: promo ? promo.code : '', discount, deliveryFee, total, paymentStatus: 'À régler', paymentProvider:'SumUp', idempotencyKey, trackingToken: crypto.randomBytes(18).toString('base64url'), loyaltyPoints: settings.loyaltyEnabled ? Math.floor(total*settings.pointsPerEuro) : 0
      };
      try{
        const {checkout}=await createSumUpCheckout(order,1);
        order.sumupAttempt=1;
        order.sumupCheckoutId=checkout.id;
        order.sumupCheckoutReference=checkout.checkout_reference;
        order.sumupPaymentUrl=checkout.hosted_checkout_url;
        order.sumupStatus=checkout.status||'PENDING';
        order.sumupCreatedAt=checkout.date||new Date().toISOString();
      }catch(error){
        audit(req,'sumup.checkout.failed',{orderId:order.id,error:cleanText(error.message,240)});
        return json(res,502,{error:`Le paiement SumUp n’a pas pu être préparé : ${cleanText(error.message,200)}`});
      }
      let accountCreated=false;
      if(body.createAccount?.enabled===true&&!account){
        const password=String(body.createAccount?.password||''),privacyAccepted=body.createAccount?.privacyAccepted===true,customers=readJson(CUSTOMERS_FILE,[]),email=String(order.customer.email||'').toLowerCase();
        if(password.length>=10&&privacyAccepted&&!customers.some(c=>c.email===email)){
          const customer={id:crypto.randomUUID(),name:order.customer.name,email,phone:order.customer.phone,passwordHash:createPasswordHash(password),addresses:[],authVersion:1,passwordResetVersion:0,active:true,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
          if(method==='Livraison à domicile'&&order.fulfillment.address)customer.addresses.push({id:crypto.randomUUID(),label:'Adresse de commande',address:order.fulfillment.address,postalCode:order.fulfillment.postalCode,city:order.fulfillment.city});
          customers.push(customer);writeJson(CUSTOMERS_FILE,customers);order.customerId=customer.id;accountCreated=true;audit(req,'customer.created.after-order',{customerId:customer.id,orderId:order.id});void welcomeEmail(customer);
        }
      }
      orders.unshift(order); writeJson(ORDERS_FILE, orders);
      audit(req, 'order.created', { orderId: order.id, total: order.total });
      return json(res, 201, { id: order.id, status: order.status, total: order.total, createdAt: order.createdAt, trackingToken:order.trackingToken, accountCreated, paymentProvider:'SumUp', paymentStatus:order.paymentStatus, checkoutId:order.sumupCheckoutId, paymentUrl:order.sumupPaymentUrl });
    }
    if (pathname === '/api/admin/login' && req.method === 'POST') {
      if (!rateLimit(req, res, 'admin-login', 10, 15 * 60 * 1000)) return;
      const body = await parseBody(req, 8 * 1024);
      const emailOk = constantTimeEqual(String(body.email || '').trim().toLowerCase(), ADMIN_EMAIL);
      const passOk = verifyPassword(body.password);
      if (!emailOk || !passOk) { audit(req, 'admin.login.failed', { email: cleanText(body.email,120) }); return json(res, 401, { error: 'Identifiants incorrects.' }); }
      const csrf = crypto.randomBytes(24).toString('base64url');
      const token = signSession({ role: 'admin', csrf, exp: Date.now() + 8 * 60 * 60 * 1000 });
      audit(req, 'admin.login.success', { email: ADMIN_EMAIL });
      return json(res, 200, { authenticated: true, csrf }, { 'Set-Cookie': sessionCookie(token) });
    }
    if (pathname === '/api/admin/session' && req.method === 'GET') {
      const session = requireAdmin(req, res); if (!session) return;
      return json(res, 200, { authenticated: true, csrf: session.csrf });
    }
    if (pathname === '/api/admin/logout' && req.method === 'POST') {
      const session = requireAdmin(req, res, true); if (!session) return;
      audit(req, 'admin.logout');
      return json(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookie() });
    }
    if (pathname === '/api/withdrawals' && req.method === 'POST') {
      if (!rateLimit(req,res,'withdrawal',5,60*60*1000)) return;
      const body=await parseBody(req,16*1024),orderId=cleanText(body.orderId,60),email=String(body.email||'').trim().toLowerCase(),name=cleanText(body.name,100),details=cleanText(body.details,800);
      if(!orderId||!validEmail(email)||!name)return json(res,400,{error:'Nom, e-mail et numéro de commande sont obligatoires.'});
      const order=readJson(ORDERS_FILE,[]).find(o=>o.id===orderId&&String(o.customer?.email||'').toLowerCase()===email);
      if(!order)return json(res,404,{error:'Commande introuvable avec cet e-mail.'});
      const products=readJson(PRODUCTS_FILE,[]),eligible=(order.items||[]).filter(i=>{const p=products.find(x=>x.id===i.productId);return !p||p.withdrawalExcluded!==true});
      if(!eligible.length)return json(res,409,{error:'Cette commande ne contient aucun article indiqué comme éligible à la rétractation. Consultez les CGV ou contactez la boulangerie en cas de doute.'});
      const requests=readJson(WITHDRAWALS_FILE,[]),createdAt=new Date().toISOString(),id=`RET-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const request={id,orderId,email,name,details,createdAt,status:'Reçue',eligibleItems:eligible.map(i=>({productId:i.productId,name:i.name,qty:i.qty}))};
      requests.unshift(request);writeJson(WITHDRAWALS_FILE,requests);audit(req,'withdrawal.created',{id,orderId});
      return json(res,201,{id,orderId,createdAt,status:'Reçue',message:'Votre déclaration de rétractation a bien été enregistrée.'});
    }
    if (pathname === '/api/admin/orders' && req.method === 'GET') { if (!requireAdmin(req,res)) return; return json(res, 200, readJson(ORDERS_FILE, [])); }
    if (pathname === '/api/admin/orders/test' && req.method === 'POST') {
      if (!requireAdmin(req,res,true)) return;
      const orders=readJson(ORDERS_FILE,[]), products=readJson(PRODUCTS_FILE,[]).filter(p=>p.available);
      const product=products[0]||{id:'test-produit',name:'Produit de test',price:20,sizes:[{label:'Standard',extra:0}]};
      const size=(product.sizes||[{label:'Standard',extra:0}])[0], qty=1, unitPrice=Number(product.price||20)+Number(size.extra||0);
      const now=new Date(), order={
        id:`LGY-TEST-${now.getFullYear()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`,
        trackingToken:crypto.randomBytes(24).toString('base64url'),
        idempotencyKey:`admin-test-${crypto.randomUUID()}`,
        customer:{name:'Client Test LGY',email:'test-client@lgy.fr',phone:'06 00 00 00 00'},
        fulfillment:{method:'Livraison à domicile',address:'1 rue de la Boulangerie',postalCode:'53640',city:'Le Horps',date:parisDateString(1),slot:(getSettings().slots||['09:00 - 11:00'])[0]},
        items:[{productId:product.id,name:product.name,size:size.label,qty,unitPrice,lineTotal:unitPrice,message:'Commande de test - ne pas préparer'}],
        subtotal:unitPrice,discount:0,promoCode:'',deliveryFee:0,total:unitPrice,
        status:'Commande reçue',paymentStatus:'À régler',note:'Commande de test créée depuis le tableau de bord administrateur.',testOrder:true,
        loyaltyPoints:0,createdAt:now.toISOString()
      };
      orders.unshift(order); writeJson(ORDERS_FILE,orders); audit(req,'order.test.created',{orderId:order.id}); return json(res,201,order);
    }
    if (pathname === '/api/admin/backup' && req.method === 'GET') {
      if (!requireAdmin(req,res)) return;
      return json(res,200,{
        exportedAt:new Date().toISOString(),version:'LGY.fr V6.6',
        settings:getSettings(),products:readJson(PRODUCTS_FILE,[]),orders:readJson(ORDERS_FILE,[]),
        customers:readJson(CUSTOMERS_FILE,[]),promos:readJson(PROMOS_FILE,[]),withdrawals:readJson(WITHDRAWALS_FILE,[]),emailLog:readJson(EMAIL_LOG_FILE,[]),
        audit:fs.existsSync(AUDIT_FILE)?fs.readFileSync(AUDIT_FILE,'utf8'):''
      });
    }
    if (pathname === '/api/admin/dashboard' && req.method === 'GET') {
      if (!requireAdmin(req,res)) return;
      const orders = readJson(ORDERS_FILE, []), valid = orders.filter(o => o.status !== 'Annulée'), paid = valid.filter(o => o.paymentStatus === 'Payé');
      const revenue = valid.reduce((n,o)=>n+Number(o.total||0),0), paidRevenue = paid.reduce((n,o)=>n+Number(o.total||0),0);
      const pendingRevenue = valid.filter(o=>o.paymentStatus==='À régler').reduce((n,o)=>n+Number(o.total||0),0), today = new Date().toISOString().slice(0,10);
      return json(res, 200, { ordersCount: orders.length, todayOrders: orders.filter(o=>String(o.createdAt||'').slice(0,10)===today).length, revenue, paidRevenue, pendingRevenue, averageBasket: valid.length ? revenue/valid.length : 0, customersCount: customerSummary(orders).length, byStatus:[...ORDER_STATUSES].map(status=>({status,count:orders.filter(o=>o.status===status).length})), recent:orders.slice(0,5) });
    }
    if (pathname === '/api/admin/upload-image' && req.method === 'POST') {
      if(!requireAdmin(req,res,true))return;
      const body=await parseBody(req,6*1024*1024),match=String(body.dataUrl||'').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if(!match)return json(res,400,{error:'Image invalide. Formats acceptés : PNG, JPEG ou WebP.'});
      const ext=match[1]==='jpeg'?'jpg':match[1],buffer=Buffer.from(match[2],'base64');
      if(buffer.length<100||buffer.length>5*1024*1024)return json(res,400,{error:'L’image doit peser moins de 5 Mo.'});
      const fileName=`product-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`,target=path.join(UPLOADS_DIR,fileName);
      fs.writeFileSync(target,buffer,{mode:0o644}); audit(req,'product.image.uploaded',{fileName,size:buffer.length});
      return json(res,201,{image:`/uploads/${fileName}`});
    }
    if (pathname === '/api/admin/hero-image' && req.method === 'POST') {
      if(!requireAdmin(req,res,true))return;
      const body=await parseBody(req,6*1024*1024),match=String(body.dataUrl||'').match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/);
      if(!match)return json(res,400,{error:'Image invalide. Formats acceptés : PNG, JPEG ou WebP.'});
      const ext=match[1]==='jpeg'?'jpg':match[1],buffer=Buffer.from(match[2],'base64');
      if(buffer.length<100||buffer.length>5*1024*1024)return json(res,400,{error:'L’image doit peser moins de 5 Mo.'});
      const fileName=`hero-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`,target=path.join(UPLOADS_DIR,fileName);
      fs.writeFileSync(target,buffer,{mode:0o644});
      const settings=getSettings(),old=settings.heroImage;
      settings.heroImage=`/uploads/${fileName}`; settings.heroImageVisible=true; writeJson(SETTINGS_FILE,settings);
      if(/^\/uploads\//.test(old||'')){const oldPath=path.join(UPLOADS_DIR,path.basename(old));try{if(fs.existsSync(oldPath))fs.unlinkSync(oldPath)}catch{}}
      audit(req,'settings.hero-image.updated',{fileName,size:buffer.length});
      return json(res,201,{heroImage:settings.heroImage});
    }
    if (pathname === '/api/admin/hero-image' && req.method === 'DELETE') {
      if(!requireAdmin(req,res,true))return;
      const settings=getSettings(),old=settings.heroImage;
      if(/^\/uploads\//.test(old||'')){const oldPath=path.join(UPLOADS_DIR,path.basename(old));try{if(fs.existsSync(oldPath))fs.unlinkSync(oldPath)}catch{}}
      settings.heroImage=''; settings.heroImageVisible=false; writeJson(SETTINGS_FILE,settings);
      audit(req,'settings.hero-image.deleted'); return json(res,200,{ok:true});
    }
    if (pathname === '/api/admin/withdrawals' && req.method === 'GET') { if(!requireAdmin(req,res))return; return json(res,200,readJson(WITHDRAWALS_FILE,[])); }
    if (/^\/api\/admin\/withdrawals\/[^/]+$/.test(pathname) && req.method === 'PATCH') {
      if(!requireAdmin(req,res,true))return;
      const id=decodeURIComponent(pathname.split('/').pop()),body=await parseBody(req,8*1024),items=readJson(WITHDRAWALS_FILE,[]),idx=items.findIndex(x=>x.id===id);
      if(idx<0)return json(res,404,{error:'Demande introuvable.'});
      const status=['Reçue','Traitée','Refusée'].includes(String(body.status))?String(body.status):items[idx].status;
      items[idx]={...items[idx],status,adminNote:cleanText(body.adminNote,600),updatedAt:new Date().toISOString()};writeJson(WITHDRAWALS_FILE,items);audit(req,'withdrawal.updated',{id,status});return json(res,200,items[idx]);
    }
    if (pathname === '/api/admin/payments/sumup/status' && req.method === 'GET') {
      if(!requireAdmin(req,res))return;
      return json(res,200,{provider:'SumUp',configured:sumupConfigured(),apiKeyPresent:Boolean(SUMUP_API_KEY),merchantCode:SUMUP_MERCHANT_CODE||'',appUrl:APP_URL});
    }
    if (/^\/api\/admin\/payments\/sumup\/reconcile\/[^/]+$/.test(pathname) && req.method === 'POST') {
      if(!requireAdmin(req,res,true))return;
      const orderId=decodeURIComponent(pathname.split('/').pop()),order=readJson(ORDERS_FILE,[]).find(o=>o.id===orderId);
      if(!order?.sumupCheckoutId)return json(res,404,{error:'Aucun paiement SumUp associé.'});
      try{const result=await reconcileSumUpCheckout(order.sumupCheckoutId);return json(res,200,result.order)}catch(error){return json(res,502,{error:cleanText(error.message,240)})}
    }
    if (pathname === '/api/admin/email/status' && req.method === 'GET') {
      if(!requireAdmin(req,res))return;
      return json(res,200,{configured:emailConfigured(),provider:'Resend',from:RESEND_FROM_EMAIL||'',replyTo:RESEND_REPLY_TO||'',appUrl:APP_URL,apiKeyPresent:Boolean(RESEND_API_KEY),recent:readJson(EMAIL_LOG_FILE,[]).slice(0,25)});
    }
    if (pathname === '/api/admin/email/preview' && req.method === 'GET') {
      if(!requireAdmin(req,res))return;
      const type=String(url.searchParams.get('type')||'welcome');
      const sampleCustomer={name:'Camille Martin',email:'camille@example.com'};
      const sampleOrder={id:'LGY-DEMO-2408',trackingToken:'demo-token',customer:sampleCustomer,total:24.5,status:'En préparation',fulfillment:{method:'Retrait en boutique',date:'22/08/2026',slot:'09:00 – 11:00'},items:[{productId:'demo-1',name:'Brioche artisanale',size:'500 g',qty:1,unitPrice:14.5,lineTotal:14.5},{productId:'demo-2',name:'Biscuits du moment',size:'250 g',qty:1,unitPrice:10,lineTotal:10}]};
      let html='';
      if(type==='order'){
        const rows=sampleOrder.items.map(i=>`<tr><td style="padding:10px 0;border-bottom:1px solid #eee2d4"><b>${i.qty} × ${htmlEscape(i.name)}</b><br><span style="color:#8a7467;font-size:11px">${htmlEscape(i.size)}</span></td><td align="right" style="padding:10px 0;border-bottom:1px solid #eee2d4;font-weight:800">${emailMoney(i.lineTotal)}</td></tr>`).join('');
        html=emailShell({preheader:'Aperçu d’une confirmation de commande.',eyebrow:'Confirmation de commande',title:'Merci pour votre commande',body:`<p>Bonjour <b>Camille Martin</b>,</p><p>Votre commande est bien enregistrée.</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}<tr><td style="padding-top:14px"><b>Total</b></td><td align="right" style="padding-top:14px;font-size:18px;font-weight:900">${emailMoney(sampleOrder.total)}</td></tr></table>${emailInfoBox('Retrait en boutique','22/08/2026 · 09:00 – 11:00','cream')}`,buttonLabel:'Retour sur LGY.fr',buttonUrl:APP_URL,accent:'gold'});
      }else if(type==='reset'){
        html=emailShell({preheader:'Lien sécurisé valable 30 minutes.',eyebrow:'Sécurité de votre compte',title:'Réinitialiser votre mot de passe',body:`<p>Bonjour <b>Camille Martin</b>,</p><p>Une demande de réinitialisation du mot de passe vient d’être reçue.</p>${emailInfoBox('Lien sécurisé valable 30 minutes','Ce lien est personnel et à usage unique.','warning')}<p>Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail.</p>`,buttonLabel:'Choisir un nouveau mot de passe',buttonUrl:`${APP_URL}/mot-de-passe-oublie?token=apercu`,accent:'gold'});
      }else if(type==='status'){
        html=emailShell({preheader:'Votre commande avance.',eyebrow:'Mise à jour de commande',title:'Votre commande avance',body:`<p>Bonjour <b>Camille Martin</b>,</p><p>La commande <b>${sampleOrder.id}</b> vient d’être mise à jour.</p>${emailInfoBox('Nouveau statut','<b style="font-size:16px">En préparation</b>','green')}`,buttonLabel:'Voir la boutique',buttonUrl:`${APP_URL}/boutique`,accent:'green'});
      }else{
        html=emailShell({preheader:'Votre compte LGY est prêt.',eyebrow:'Bienvenue dans votre espace',title:getSettings().emailWelcomeTitle||'Bienvenue chez LGY',body:`<p>Bonjour <b>Camille Martin</b>,</p><p>${htmlEscape(getSettings().emailWelcomeText||'Votre compte client est prêt.')}</p>${emailInfoBox('Votre espace LGY est ouvert','Retrouvez vos commandes, vos adresses et vos informations personnelles.','cream')}<div>${emailPill('Commandes')}${emailPill('Adresses')}${emailPill('Paiement sécurisé')}</div>`,buttonLabel:'Accéder à mon compte',buttonUrl:`${APP_URL}/compte`,accent:'gold'});
      }
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'SAMEORIGIN','Content-Security-Policy':"default-src 'none'; img-src 'self' http: https: data:; style-src 'unsafe-inline'; frame-ancestors 'self';",'Cross-Origin-Resource-Policy':'same-origin'});return res.end(html);
    }
    if (pathname === '/api/admin/email/test' && req.method === 'POST') {
      if(!requireAdmin(req,res,true))return;
      const body=await parseBody(req,8*1024),to=String(body.to||'').trim().toLowerCase();
      if(!validEmail(to))return json(res,400,{error:'Adresse e-mail de test invalide.'});
      const sent=await testConfigurationEmail(to);
      if(!sent.ok)return json(res,502,{error:sent.skipped?'Resend n’est pas encore configuré dans Railway.':`Envoi impossible : ${sent.error||'erreur inconnue'}`});
      return json(res,200,{ok:true,id:sent.id||''});
    }
    if (pathname === '/api/admin/settings' && req.method === 'GET') { if (!requireAdmin(req,res)) return; return json(res,200,getSettings()); }
    if (pathname === '/api/admin/settings' && req.method === 'PUT') { if(!requireAdmin(req,res,true))return; const body=await parseBody(req,32*1024); const settings=sanitizeSettings(body); writeJson(SETTINGS_FILE,settings); audit(req,'settings.updated'); return json(res,200,settings); }
    if (pathname === '/api/admin/customers' && req.method === 'GET') {
      if (!requireAdmin(req,res)) return;
      const orders=readJson(ORDERS_FILE,[]);
      const registered=readJson(CUSTOMERS_FILE,[]);
      const byEmail=new Map(customerSummary(orders).map(c=>[String(c.email||'').toLowerCase(),c]));
      const customers=registered.map(c=>{
        const summary=byEmail.get(String(c.email||'').toLowerCase())||{};
        return {id:c.id,name:c.name,email:c.email,phone:c.phone||'',active:c.active!==false,registered:true,createdAt:c.createdAt,addressesCount:(c.addresses||[]).length,ordersCount:summary.ordersCount||0,totalSpent:summary.totalSpent||0,lastOrderAt:summary.lastOrderAt||null};
      });
      for(const summary of byEmail.values()) if(!customers.some(c=>c.email===summary.email)) customers.push({...summary,id:'guest:'+summary.email,active:true,registered:false,createdAt:null,addressesCount:0});
      customers.sort((a,b)=>String(b.lastOrderAt||b.createdAt||'').localeCompare(String(a.lastOrderAt||a.createdAt||'')));
      return json(res,200,customers);
    }
    if (/^\/api\/admin\/customers\/[^/]+$/.test(pathname) && req.method === 'PATCH') {
      if(!requireAdmin(req,res,true))return;
      const id=decodeURIComponent(pathname.split('/').pop()),body=await parseBody(req,8*1024),customers=readJson(CUSTOMERS_FILE,[]),index=customers.findIndex(c=>c.id===id);
      if(index<0)return json(res,404,{error:'Compte client introuvable.'});
      customers[index].active=body.active!==false;
      customers[index].updatedAt=new Date().toISOString();
      writeJson(CUSTOMERS_FILE,customers);
      audit(req,'customer.admin.status',{customerId:id,active:customers[index].active});
      return json(res,200,{id,active:customers[index].active});
    }
    if (pathname === '/api/admin/promos' && req.method === 'GET') { if (!requireAdmin(req,res)) return; return json(res, 200, readJson(PROMOS_FILE, [])); }
    if (pathname === '/api/admin/promos' && req.method === 'POST') {
      if (!requireAdmin(req,res,true)) return;
      const body = await parseBody(req, 16*1024), promos = readJson(PROMOS_FILE, []), code = normalizePromoCode(body.code);
      if (!code || !['percent','fixed'].includes(body.type) || !validMoney(body.value,0.01,10000) || (body.type === 'percent' && Number(body.value) > 100)) return json(res,400,{error:'Code promo invalide.'});
      if (promos.some(p=>normalizePromoCode(p.code)===code)) return json(res,409,{error:'Ce code existe déjà.'});
      const promo={id:crypto.randomUUID(),code,label:cleanText(body.label,80),type:body.type,value:Number(body.value),minOrder:Math.max(0,Number(body.minOrder||0)),maxDiscount:Math.max(0,Number(body.maxDiscount||0)),maxUses:Math.max(0,Math.trunc(Number(body.maxUses||0))),uses:0,startsAt:body.startsAt||'',endsAt:body.endsAt||'',active:body.active!==false,createdAt:new Date().toISOString()};
      promos.unshift(promo); writeJson(PROMOS_FILE,promos); audit(req,'promo.created',{promoId:promo.id,code:promo.code}); return json(res,201,promo);
    }
    if (/^\/api\/admin\/promos\/[^/]+$/.test(pathname) && ['PUT','DELETE'].includes(req.method)) {
      if (!requireAdmin(req,res,true)) return;
      const id=decodeURIComponent(pathname.split('/').pop()), promos=readJson(PROMOS_FILE,[]), index=promos.findIndex(p=>p.id===id);
      if(index<0)return json(res,404,{error:'Code promo introuvable.'});
      if(req.method==='DELETE'){const [removed]=promos.splice(index,1);writeJson(PROMOS_FILE,promos);audit(req,'promo.deleted',{promoId:id});return json(res,200,removed);}
      const body=await parseBody(req,16*1024); const allowed={};
      if (body.active != null) allowed.active = Boolean(body.active);
      if (body.label != null) allowed.label = cleanText(body.label,80);
      if (body.endsAt != null) allowed.endsAt = String(body.endsAt).slice(0,40);
      promos[index]={...promos[index],...allowed,id}; writeJson(PROMOS_FILE,promos); audit(req,'promo.updated',{promoId:id}); return json(res,200,promos[index]);
    }
    if (/^\/api\/admin\/orders\/[^/]+$/.test(pathname) && req.method === 'PATCH') {
      if (!requireAdmin(req,res,true)) return;
      const id=decodeURIComponent(pathname.split('/').pop()), body=await parseBody(req,8*1024), orders=readJson(ORDERS_FILE,[]), index=orders.findIndex(o=>o.id===id);
      if(index<0)return json(res,404,{error:'Commande introuvable.'});
      const nextStatus=body.status==null?orders[index].status:String(body.status), nextPayment=body.paymentStatus==null?orders[index].paymentStatus:String(body.paymentStatus);
      if(!ORDER_STATUSES.has(nextStatus)||!PAYMENT_STATUSES.has(nextPayment))return json(res,400,{error:'Statut invalide.'});
      const previousStatus=orders[index].status;orders[index].status=nextStatus; orders[index].paymentStatus=nextPayment; writeJson(ORDERS_FILE,orders); audit(req,'order.updated',{orderId:id,status:nextStatus,paymentStatus:nextPayment}); if(previousStatus!==nextStatus&&validEmail(orders[index].customer?.email))void orderStatusEmail(orders[index]); return json(res,200,orders[index]);
    }
    if (pathname === '/api/admin/categories' && req.method === 'GET') {
      if(!requireAdmin(req,res))return;
      return json(res,200,{categories:getProductCategories()});
    }
    if (pathname === '/api/admin/categories' && req.method === 'POST') {
      if(!requireAdmin(req,res,true))return;
      const body=await parseBody(req,8*1024),name=cleanText(body.name,40);
      if(!name||name.toLowerCase()==='tous')return json(res,400,{error:'Nom de catégorie invalide.'});
      const settings=getSettings(),categories=Array.isArray(settings.productCategories)?settings.productCategories:[];
      if(categories.some(x=>String(x).toLowerCase()===name.toLowerCase()))return json(res,409,{error:'Cette catégorie existe déjà.'});
      if(categories.length>=30)return json(res,400,{error:'Maximum 30 catégories.'});
      settings.productCategories=[...categories,name]; writeJson(SETTINGS_FILE,settings); audit(req,'category.created',{name});
      return json(res,201,{categories:settings.productCategories});
    }
    if (/^\/api\/admin\/categories\/[^/]+$/.test(pathname) && req.method === 'DELETE') {
      if(!requireAdmin(req,res,true))return;
      const name=cleanText(decodeURIComponent(pathname.split('/').pop()),40),settings=getSettings(),categories=Array.isArray(settings.productCategories)?settings.productCategories:[];
      const actual=categories.find(x=>String(x).toLowerCase()===name.toLowerCase());
      if(!actual)return json(res,404,{error:'Catégorie introuvable.'});
      if(categories.length<=1)return json(res,409,{error:'Conservez au moins une catégorie dans la boutique.'});
      const products=readJson(PRODUCTS_FILE,[]);
      if(products.some(p=>String(p.category||'').toLowerCase()===String(actual).toLowerCase()))return json(res,409,{error:'Cette catégorie contient encore des articles. Déplacez-les avant de la supprimer.'});
      settings.productCategories=categories.filter(x=>String(x).toLowerCase()!==String(actual).toLowerCase()); writeJson(SETTINGS_FILE,settings); audit(req,'category.deleted',{name:actual});
      return json(res,200,{categories:settings.productCategories});
    }
    if (pathname === '/api/admin/products' && req.method === 'GET') { if(!requireAdmin(req,res))return; return json(res,200,readJson(PRODUCTS_FILE,[])); }
    if (pathname === '/api/admin/products' && req.method === 'POST') {
      if (!requireAdmin(req,res,true)) return;
      const body=await parseBody(req,32*1024); if(!validateProduct(body))return json(res,400,{error:'Produit invalide.'}); if(!isAllowedProductCategory(body.category))return json(res,400,{error:'Choisissez une catégorie créée dans l’administration.'});
      const products=readJson(PRODUCTS_FILE,[]), id=safeId(body.id||body.name); if(!id||products.some(p=>p.id===id))return json(res,409,{error:'Cet identifiant existe déjà.'});
      const product={id,...sanitizeProduct(body)};
      if(product.visible!==false&&product.available!==false&&!productFoodInfoReady(product))return json(res,400,{error:'Complétez la quantité/format, les allergènes et, pour un produit préemballé, les ingrédients avant de le rendre disponible.'});
      products.push(product); writeJson(PRODUCTS_FILE,products); audit(req,'product.created',{productId:id}); return json(res,201,product);
    }
    if (/^\/api\/admin\/products\/[^/]+$/.test(pathname) && ['PUT','DELETE'].includes(req.method)) {
      if (!requireAdmin(req,res,true)) return;
      const id=decodeURIComponent(pathname.split('/').pop()), products=readJson(PRODUCTS_FILE,[]), index=products.findIndex(p=>p.id===id); if(index<0)return json(res,404,{error:'Produit introuvable.'});
      if(req.method==='DELETE'){const [removed]=products.splice(index,1);writeJson(PRODUCTS_FILE,products);audit(req,'product.deleted',{productId:id});return json(res,200,removed);}
      const body=await parseBody(req,32*1024); const candidate={...products[index],...body}; if(!validateProduct(candidate))return json(res,400,{error:'Produit invalide.'}); if(!isAllowedProductCategory(candidate.category))return json(res,400,{error:'Choisissez une catégorie créée dans l’administration.'});
      const updated={id,...sanitizeProduct({...products[index],...body},products[index])};
      if(updated.visible!==false&&updated.available!==false&&!productFoodInfoReady(updated))return json(res,400,{error:'Complétez la quantité/format, les allergènes et, pour un produit préemballé, les ingrédients avant de le rendre disponible.'});
      products[index]=updated; writeJson(PRODUCTS_FILE,products); audit(req,'product.updated',{productId:id}); return json(res,200,products[index]);
    }
    if (pathname.startsWith('/api/')) return json(res,404,{error:'Route introuvable.'});
    if (pathname === '/suivi') {
      res.writeHead(302,{Location:'/compte', 'Cache-Control':'no-cache'});
      return res.end();
    }
    if (pathname === '/contact') {
      res.writeHead(301,{Location:'/', 'Cache-Control':'no-cache'});
      return res.end();
    }

    if (!['GET','HEAD'].includes(req.method)) return json(res,405,{error:'Méthode non autorisée.'},{Allow:'GET, HEAD'});
    if (!serveStatic(req,res,pathname)) return json(res,404,{error:'Page introuvable.'});
  } catch (error) {
    if (!res.headersSent) json(res,error.status||500,{error:error.status&&error.status<500?error.message:'Erreur interne du serveur.'});
    if (!error.status || error.status >= 500) console.error(error);
  }
});
server.requestTimeout = 15_000;
server.headersTimeout = 10_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 100;
server.listen(PORT,'0.0.0.0',()=>{
  console.log(`LGY.fr disponible sur http://localhost:${PORT} (${NODE_ENV})`);
  if (!process.env.TOKEN_SECRET) console.warn('⚠ Configurez TOKEN_SECRET dans Railway pour conserver les sessions entre redéploiements.');
});
