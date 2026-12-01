require("dotenv").config();
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcryptjs");
const multer = require("multer");
const helmet = require("helmet");
const path = require("path");

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes("render.com")
    ? { rejectUnauthorized: false } : undefined
});
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|gif)$/.test(file.mimetype))
});

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
app.use(session({
  store: new PgSession({ pool, tableName: "user_sessions", createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET || "change-this-secret-before-production",
  resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 7*24*60*60*1000 }
}));

const categories = ["موبایل و تبلت","کامپیوتر و لوازم جانبی","خانه و آشپزخانه","خودرو و موتورسیکلت","پوشاک و کفش","ورزش و سرگرمی","کتاب و لوازم تحریر","سایر"];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const money = n => new Intl.NumberFormat("fa-IR").format(Number(n)||0);
function page(title, body, user=null) {
  return `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | بازارچه</title><link rel="stylesheet" href="/style.css"></head><body>
  <header><a class="brand" href="/">بازارچه</a><nav><a href="/">خانه</a><a href="/new">ثبت آگهی</a>${user?`<a href="/me">حساب من</a><form class="inline" method="post" action="/logout"><button class="link">خروج</button></form>`:`<a href="/login">ورود</a><a href="/register">ثبت‌نام</a>`}</nav></header>
  <main>${body}</main><footer>بازارچه — بستری برای معرفی کالاها و ارتباط مستقیم خریدار و فروشنده</footer></body></html>`;
}
function notice(msg){return `<div class="notice">${esc(msg)}</div>`}
function auth(req,res,next){if(!req.session.user)return res.redirect("/login");next()}
function admin(req,res,next){if(!req.session.user || !req.session.user.is_admin)return res.status(403).send(page("عدم دسترسی",notice("دسترسی مدیر لازم است."),req.session.user));next()}
async function init(){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS users(
 id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL,
 password TEXT NOT NULL, phone TEXT NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
 );
 CREATE TABLE IF NOT EXISTS listings(
 id SERIAL PRIMARY KEY, user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
 title TEXT NOT NULL, description TEXT NOT NULL, price BIGINT NOT NULL CHECK(price>=0),
 category TEXT NOT NULL, phone TEXT NOT NULL, image BYTEA, image_type TEXT,
 approved BOOLEAN DEFAULT FALSE, created_at TIMESTAMPTZ DEFAULT NOW()
 );
 CREATE TABLE IF NOT EXISTS user_sessions(
 sid VARCHAR NOT NULL PRIMARY KEY, sess JSON NOT NULL, expire TIMESTAMP(6) NOT NULL
 );
 CREATE INDEX IF NOT EXISTS listings_search_idx ON listings(approved, category, price);
 `);
}
function listingCard(x){
 return `<article class="card"><a href="/item/${x.id}">${x.image?`<img src="/image/${x.id}" alt="${esc(x.title)}">`:`<div class="placeholder">بدون تصویر</div>`}</a><div class="cardbody"><span class="tag">${esc(x.category)}</span><h3><a href="/item/${x.id}">${esc(x.title)}</a></h3><strong>${money(x.price)} تومان</strong><small>فروشنده: <a href="/seller/${x.user_id}">${esc(x.seller_name)}</a></small></div></article>`;
}
app.get("/", async(req,res)=>{
 const {q="",category="",min="",max="",sort="new"}=req.query;
 let sql=`SELECT l.*,u.name seller_name FROM listings l JOIN users u ON u.id=l.user_id WHERE l.approved=TRUE`;
 const args=[];
 if(q){args.push(`%${q}%`);sql+=` AND (l.title ILIKE $${args.length} OR l.description ILIKE $${args.length})`;}
 if(category){args.push(category);sql+=` AND l.category=$${args.length}`;}
 if(min!=="" && Number.isFinite(Number(min))){args.push(Number(min));sql+=` AND l.price >= $${args.length}`;}
 if(max!=="" && Number.isFinite(Number(max))){args.push(Number(max));sql+=` AND l.price <= $${args.length}`;}
 sql+=sort==="cheap"?" ORDER BY l.price ASC":" ORDER BY l.created_at DESC";
 const r=await pool.query(sql,args);
 const options=categories.map(c=>`<option ${category===c?"selected":""}>${esc(c)}</option>`).join("");
 res.send(page("آگهی‌ها",`<section class="hero"><h1>خرید و فروش آسان</h1><p>محصولت رو معرفی کن؛ خریدار مستقیم با فروشنده ارتباط می‌گیره.</p><a class="btn" href="/new">+ ثبت آگهی رایگان</a></section>
 <form class="filters" method="get"><input name="q" placeholder="دنبال چه محصولی هستی؟" value="${esc(q)}"><select name="category"><option value="">همه دسته‌ها</option>${options}</select><input name="min" type="number" min="0" placeholder="حداقل قیمت" value="${esc(min)}"><input name="max" type="number" min="0" placeholder="حداکثر قیمت" value="${esc(max)}"><select name="sort"><option value="new">جدیدترین</option><option value="cheap" ${sort==="cheap"?"selected":""}>ارزان‌ترین</option></select><button class="btn">جست‌وجو</button></form>
 <h2>آگهی‌های تأییدشده</h2><section class="grid">${r.rows.length?r.rows.map(listingCard).join(""):`<p>هنوز آگهی تأییدشده‌ای وجود ندارد.</p>`}</section>`,req.session.user));
});
app.get("/register",(req,res)=>res.send(page("ثبت‌نام",`<section class="formbox"><h1>ساخت حساب کاربری</h1><form method="post" action="/register"><label>نام نمایشی</label><input name="name" required maxlength="60"><label>ایمیل</label><input name="email" type="email" required><label>شماره تماس</label><input name="phone" required maxlength="30"><label>رمز عبور (حداقل ۸ کاراکتر)</label><input name="password" type="password" minlength="8" required><button class="btn">ثبت‌نام</button></form></section>`)));
app.post("/register",async(req,res)=>{try{
 const {name,email,phone,password}=req.body;if(!name||!email||!phone||!password||password.length<8)return res.send(page("ثبت‌نام",notice("اطلاعات را کامل وارد کن؛ رمز باید حداقل ۸ کاراکتر باشد.")));
 const hash=await bcrypt.hash(password,12);const r=await pool.query("INSERT INTO users(name,email,password,phone) VALUES($1,$2,$3,$4) RETURNING id,name,email",( [name.trim(),email.toLowerCase().trim(),hash,phone.trim()] ));
 req.session.user={...r.rows[0],is_admin:false};res.redirect("/");
 }catch(e){res.status(400).send(page("خطا",notice("این ایمیل قبلاً ثبت شده یا اطلاعات معتبر نیست.")));}});
app.get("/login",(req,res)=>res.send(page("ورود",`<section class="formbox"><h1>ورود به حساب</h1><form method="post" action="/login"><label>ایمیل</label><input name="email" type="email" required><label>رمز عبور</label><input name="password" type="password" required><button class="btn">ورود</button></form></section>`)));
app.post("/login",async(req,res)=>{const r=await pool.query("SELECT * FROM users WHERE email=$1",[String(req.body.email||"").toLowerCase().trim()]);if(!r.rowCount||!await bcrypt.compare(req.body.password,r.rows[0].password))return res.status(401).send(page("ورود",notice("ایمیل یا رمز عبور اشتباه است.")));const u=r.rows[0];req.session.user={id:u.id,name:u.name,email:u.email,is_admin:!!process.env.ADMIN_EMAIL&&u.email===process.env.ADMIN_EMAIL.toLowerCase()};res.redirect("/")});
app.post("/logout",(req,res)=>req.session.destroy(()=>res.redirect("/")));
app.get("/new",auth,(req,res)=>res.send(page("ثبت آگهی",`<section class="formbox wide"><h1>ثبت آگهی جدید</h1><p class="muted">آگهی پس از تأیید مدیر در سایت نمایش داده می‌شود.</p><form method="post" action="/new" enctype="multipart/form-data"><label>نام محصول</label><input name="title" maxlength="120" required><label>دسته‌بندی</label><select name="category" required>${categories.map(c=>`<option>${esc(c)}</option>`).join("")}</select><label>قیمت (تومان)</label><input name="price" type="number" min="0" required><label>توضیحات</label><textarea name="description" rows="5" maxlength="3000" required></textarea><label>شماره تماس آگهی</label><input name="phone" value="${esc(req.session.user.phone||"")}" maxlength="30" required><label>عکس محصول (JPG/PNG/WEBP، حداکثر ۴ مگابایت)</label><input name="image" type="file" accept="image/jpeg,image/png,image/webp,image/gif"><button class="btn">ارسال برای بررسی</button></form></section>`,req.session.user)));
app.post("/new",auth,upload.single("image"),async(req,res)=>{const {title,description,price,category,phone}=req.body;if(!title||!description||!phone||!Number.isSafeInteger(Number(price))||Number(price)<0||!categories.includes(category))return res.status(400).send(page("خطا",notice("لطفاً همه فیلدها را درست پر کن."),req.session.user));await pool.query("INSERT INTO listings(user_id,title,description,price,category,phone,image,image_type) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",[req.session.user.id,title.trim(),description.trim(),Number(price),category,phone.trim(),req.file?.buffer||null,req.file?.mimetype||null]);res.send(page("ثبت شد",notice("آگهی ثبت شد و پس از تأیید مدیر نمایش داده می‌شود."),req.session.user));});
app.get("/image/:id",async(req,res)=>{const r=await pool.query("SELECT image,image_type FROM listings WHERE id=$1",[req.params.id]);if(!r.rowCount||!r.rows[0].image)return res.sendStatus(404);res.type(r.rows[0].image_type).send(r.rows[0].image)});
app.get("/item/:id",async(req,res)=>{const r=await pool.query("SELECT l.*,u.name seller_name FROM listings l JOIN users u ON u.id=l.user_id WHERE l.id=$1 AND (l.approved=TRUE OR l.user_id=$2)",[req.params.id,req.session.user?.id||null]);if(!r.rowCount)return res.status(404).send(page("یافت نشد",notice("آگهی پیدا نشد."),req.session.user));const x=r.rows[0],owner=req.session.user?.id===x.user_id;res.send(page(x.title,`<article class="detail">${x.image?`<img src="/image/${x.id}" alt="${esc(x.title)}">`:`<div class="placeholder">بدون تصویر</div>`}<div><span class="tag">${esc(x.category)}</span><h1>${esc(x.title)}</h1><h2>${money(x.price)} تومان</h2><p>${esc(x.description).replace(/\n/g,"<br>")}</p><p>فروشنده: <a href="/seller/${x.user_id}">${esc(x.seller_name)}</a></p><p class="phone">شماره تماس: <a href="tel:${esc(x.phone)}">${esc(x.phone)}</a></p>${!x.approved?notice("این آگهی هنوز در انتظار تأیید است."):``}${owner?`<a class="btn secondary" href="/edit/${x.id}">ویرایش آگهی</a><form method="post" action="/delete/${x.id}" onsubmit="return confirm('آگهی حذف شود؟')"><button class="danger">حذف آگهی</button></form>`:""}</div></article>`,req.session.user));});
app.get("/seller/:id",async(req,res)=>{const r=await pool.query("SELECT l.*,u.name seller_name FROM listings l JOIN users u ON u.id=l.user_id WHERE u.id=$1 AND l.approved=TRUE ORDER BY l.created_at DESC",[req.params.id]);res.send(page("فروشنده",`<h1>آگهی‌های ${esc(r.rows[0]?.seller_name||"فروشنده")}</h1><section class="grid">${r.rows.length?r.rows.map(listingCard).join(""):"هنوز آگهی فعالی ندارد."}</section>`,req.session.user));});
app.get("/me",auth,async(req,res)=>{const r=await pool.query("SELECT * FROM listings WHERE user_id=$1 ORDER BY created_at DESC",[req.session.user.id]);res.send(page("حساب من",`<h1>آگهی‌های من</h1><section class="grid">${r.rows.map(x=>`<article class="card"><div class="cardbody"><h3><a href="/item/${x.id}">${esc(x.title)}</a></h3><strong>${money(x.price)} تومان</strong><p>${x.approved?"تأییدشده":"در انتظار بررسی"}</p><a href="/edit/${x.id}">ویرایش</a></div></article>`).join("")||"هنوز آگهی ثبت نکرده‌ای."}</section>${req.session.user.is_admin?`<p><a class="btn" href="/admin">پنل مدیریت</a></p>`:""}`,req.session.user));});
app.get("/edit/:id",auth,async(req,res)=>{const r=await pool.query("SELECT * FROM listings WHERE id=$1 AND user_id=$2",[req.params.id,req.session.user.id]);if(!r.rowCount)return res.sendStatus(404);const x=r.rows[0];res.send(page("ویرایش آگهی",`<section class="formbox wide"><h1>ویرایش آگهی</h1><form method="post" action="/edit/${x.id}" enctype="multipart/form-data"><label>نام محصول</label><input name="title" value="${esc(x.title)}" required><label>دسته‌بندی</label><select name="category">${categories.map(c=>`<option ${x.category===c?"selected":""}>${esc(c)}</option>`).join("")}</select><label>قیمت</label><input name="price" type="number" min="0" value="${x.price}" required><label>توضیحات</label><textarea name="description" required>${esc(x.description)}</textarea><label>شماره تماس</label><input name="phone" value="${esc(x.phone)}" required><label>عکس جدید (اختیاری)</label><input type="file" name="image" accept="image/*"><button class="btn">ذخیره تغییرات</button></form></section>`,req.session.user));});
app.post("/edit/:id",auth,upload.single("image"),async(req,res)=>{const {title,description,price,category,phone}=req.body;const r=await pool.query("SELECT id FROM listings WHERE id=$1 AND user_id=$2",[req.params.id,req.session.user.id]);if(!r.rowCount)return res.sendStatus(404);if(req.file)await pool.query("UPDATE listings SET title=$1,description=$2,price=$3,category=$4,phone=$5,image=$6,image_type=$7,approved=FALSE WHERE id=$8",[title,description,price,category,phone,req.file.buffer,req.file.mimetype,req.params.id]);else await pool.query("UPDATE listings SET title=$1,description=$2,price=$3,category=$4,phone=$5,approved=FALSE WHERE id=$6",[title,description,price,category,phone,req.params.id]);res.redirect("/me")});
app.post("/delete/:id",auth,async(req,res)=>{await pool.query("DELETE FROM listings WHERE id=$1 AND user_id=$2",[req.params.id,req.session.user.id]);res.redirect("/me")});
app.get("/admin",admin,async(req,res)=>{const r=await pool.query("SELECT l.*,u.name seller_name FROM listings l JOIN users u ON u.id=l.user_id ORDER BY l.created_at DESC");res.send(page("مدیریت",`<h1>پنل مدیریت آگهی‌ها</h1><section class="grid">${r.rows.map(x=>`<article class="card"><div class="cardbody"><h3><a href="/item/${x.id}">${esc(x.title)}</a></h3><p>${esc(x.seller_name)} — ${money(x.price)} تومان</p><p>${x.approved?"منتشر شده":"در انتظار تأیید"}</p><form method="post" action="/admin/${x.id}/approve"><button class="btn">تأیید و انتشار</button></form><form method="post" action="/admin/${x.id}/reject"><button class="danger">حذف آگهی</button></form></div></article>`).join("")||"آگهی‌ای وجود ندارد."}</section>`,req.session.user));});
app.post("/admin/:id/approve",admin,async(req,res)=>{await pool.query("UPDATE listings SET approved=TRUE WHERE id=$1",[req.params.id]);res.redirect("/admin")});
app.post("/admin/:id/reject",admin,async(req,res)=>{await pool.query("DELETE FROM listings WHERE id=$1",[req.params.id]);res.redirect("/admin")});
app.use((err,req,res,next)=>{console.error(err);res.status(400).send(page("خطا",notice(err instanceof multer.MulterError?"حجم عکس بیش از حد مجاز است.":"در پردازش درخواست خطایی رخ داد."),req.session.user))});
init().then(()=>{const port=process.env.PORT||3000;app.listen(port,"0.0.0.0",()=>console.log("Marketplace listening on "+port));}).catch(e=>{console.error("Database initialization failed",e);process.exit(1)});
