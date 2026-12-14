import {DatabaseSync} from 'node:sqlite'
import {createServer} from 'node:http'
import {readFileSync,existsSync} from 'node:fs'
import {createHmac,timingSafeEqual} from 'node:crypto'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
for(const f of ['.env','../.env'])if(existsSync(f)){process.loadEnvFile(f);break}
const {TOKEN,APP_URL,PORT=8080}=process.env,A=8717087613
const db=new DatabaseSync(process.env.DB||'./rewind.sqlite')
db.exec('CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT,started TEXT,ban INTEGER DEFAULT 0,result TEXT);CREATE TABLE IF NOT EXISTS cfg(k TEXT PRIMARY KEY,v TEXT)')
const get=k=>JSON.parse(db.prepare('SELECT v FROM cfg WHERE k=?').get(k)?.v||'null'),set=(k,v)=>db.prepare('INSERT OR REPLACE INTO cfg VALUES (?,?)').run(k,JSON.stringify(v)),row=id=>db.prepare('SELECT * FROM users WHERE id=?').get(id)
async function api(method,body={}){
 const x=await (await fetch('https://api.telegram.org/bot'+TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(35000)})).json()
 if(!x.ok)throw Error(method+' '+x.error_code)
 return x.result
}
const send=(chat_id,text,buttons=[])=>api('sendMessage',{chat_id,text,reply_markup:buttons.length?{inline_keyboard:buttons}:undefined})
const btn=(text,callback_data)=>({text,callback_data})
async function allowed(id){
 if(id===A)return true
 if(!row(id)||row(id).ban)return false
 for(const c of get('channels')||[]){
 const m=await api('getChatMember',{chat_id:c.id,user_id:id})
 if(!['member','administrator','creator'].includes(m.status)&&!m.is_member)return false
 }return true
}
async function welcome(id){
 if(row(id)?.ban)return
 if(!await allowed(id))return send(id,'Подпишись и нажми «Проверить».',[...(get('channels')||[]).map(c=>[{text:c.title,url:c.url}]),[btn('Проверить','check')]])
 const reply_markup={inline_keyboard:[[{text:'Узнать мои итоги года',web_app:{url:APP_URL}}],[{text:'Telegram-channel',url:'https://t.me/+bg1LwjkMBg0wYzli'}]]}
 const w=get('welcome')
 if(w)return api('copyMessage',{chat_id:id,from_chat_id:A,message_id:w,reply_markup})
 return send(id,'Твой 2026 в Telegram 🐥\nСоберём подарки и оценим профиль. Перед началом ты увидишь, какие данные сохраняются.',reply_markup.inline_keyboard)
}
const panel=()=>send(A,'Управление · '+db.prepare('SELECT count(*) n FROM users').get().n+' пользователей',[[btn('Приветствие','hello'),btn('Запуски','list0')],[btn('Бан по ID','ban'),btn('Разбан','free')],[btn('Подписки','channels'),btn('Добавить','add')],[btn('Сброс приветствия','reset')]])
let bot
async function handle(x){
 const q=x.callback_query,m=q?.message||x.message,u=q?.from||m?.from
 if(!u||m?.chat.type!=='private'||u.id!==m.chat.id)return
 const id=u.id,t=m.text||'',d=q?.data||''
 if(q)await api('answerCallbackQuery',{callback_query_id:q.id}).catch(()=>{})
 if(t.startsWith('/start')&&!q){
 db.prepare("INSERT INTO users(id,name,started) VALUES(?,?,datetime('now')) ON CONFLICT(id) DO UPDATE SET name=excluded.name,started=excluded.started").run(id,[u.first_name,u.last_name,u.username?'@'+u.username:''].filter(Boolean).join(' '))
 if(id===A)set('mode',null)
 return welcome(id)}
 if(t==='/delete'&&!q){db.prepare("UPDATE users SET name='Удалено',result=NULL,started=NULL WHERE id=?").run(id);return send(id,'Имя и итоги удалены. ID остаётся для контроля доступа.')}
 if(d==='check')return welcome(id)
 if(id!==A)return
 const mode=get('mode'),cs=get('channels')||[]
 if(d||t==='/admin')set('mode',null)
 if(t==='/admin')return panel()
 if(d==='reset'){set('welcome',null);return panel()}
 if(['hello','add','ban','free'].includes(d)){set('mode',d);return send(A,d==='hello'?'Пришли одним сообщением текст с эмодзи, фото, видео или GIF с подписью. Не удаляй оригинал.':d==='add'?'Бот должен быть администратором. Пришли @имя или ID и ссылку через пробел, например -1001234567890 https://t.me/+пример':'Пришли числовой ID')}
 if(d==='channels'||d.startsWith('rm')){
 const arr=cs.filter(c=>'rm'+c.id!==d);set('channels',arr)
 return send(A,'Обязательные подписки · '+arr.length,arr.map(c=>[btn('Убрать '+c.title,'rm'+c.id)]))}
 if(d.startsWith('list')){
 const n=Number(d.slice(4)),rows=db.prepare('SELECT * FROM users WHERE started IS NOT NULL ORDER BY started DESC LIMIT 10 OFFSET ?').all(n)
 return send(A,'Последние запуски · UTC',rows.map(r=>[btn((r.ban?'⛔ ':'')+r.started+' '+r.name.slice(0,30),'user'+r.id)]).concat(rows.length===10?[[btn('Дальше','list'+(n+10))]]:[]))}
 if(d.startsWith('user')){
 const r=row(+d.slice(4)),v=JSON.parse(r.result||'null')
 return send(A,r.name+' · '+r.id+'\n'+(v?'Оценка '+v.score+'/100 · уровень '+v.level+'\nОбычные '+(v.reg??'—')+' · уникальные '+(v.unique??'—')+' · TON '+(v.ton??'—')+'\nЗа год '+(v.year??'—')+' · '+v.date:'Нет итогов'),[[btn(r.ban?'Разбанить':'Забанить','toggle'+r.id)]])}
 if(d.startsWith('toggle')||mode==='ban'&&!q||mode==='free'&&!q){
 const target=Number(q?d.slice(6):t)
 if(!Number.isSafeInteger(target)||target<=0||target===A)return send(A,'Проверь ID')
 const b=q?1-row(target).ban:Number(mode==='ban')
 db.prepare('INSERT INTO users(id,ban) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET ban=excluded.ban').run(target,b);set('mode',null);return panel()}
 if(q)return
 if(mode==='hello'){
 if(!(t||m.photo||m.video||m.animation))return send(A,'Нужен текст или медиа')
 await api('copyMessage',{chat_id:A,from_chat_id:A,message_id:m.message_id})
 set('welcome',m.message_id)
 }else if(mode==='add'){
 const [key,url]=t.trim().split(/\s+/)
 if(!/^https:\/\/t\.me\/[+\w-]+$/.test(url))return send(A,'Проверь ссылку')
 const c=await api('getChat',{chat_id:key.startsWith('@')?key:Number(key)})
 if(c.type==='private'||(await api('getChatMember',{chat_id:c.id,user_id:bot.id})).status!=='administrator')return send(A,'Назначь бота администратором')
 set('channels',[...cs.filter(a=>a.id!==c.id),{id:c.id,title:c.title,url}])
 }else return
 set('mode',null);return panel()
}
function auth(raw){
 const p=new URLSearchParams(raw),h=p.get('hash'),age=Date.now()/1000-Number(p.get('auth_date'))
 p.delete('hash');p.sort()
 const secret=createHmac('sha256','WebAppData').update(TOKEN).digest()
 const sig=createHmac('sha256',secret).update([...p].map(([k,v])=>k+'='+v).join('\n')).digest()
 if(!h||!(age>=-30&&age<3600)||!timingSafeEqual(sig,Buffer.from(h,'hex')))throw Error()
 return JSON.parse(p.get('user'))
}
async function profile(u){
 const id=u.id,c=await api('getChat',{chat_id:id})
 let reg=0,unique=0,ton=0,year=0,offset=''
 let stars=0,unknown=0,notes=0,rare=null
 const senders=new Map(),months=Array(12).fill(0)
 try{do{
 const p=await api('getUserGifts',{user_id:id,offset,limit:100})
 for(const g of p.gifts){
 if(g.type==='unique'){unique++;if(g.gift.is_from_blockchain)ton++}else if(g.type==='regular')reg++;else continue
 if(g.type==='regular')stars+=g.gift.star_count||0
 const model=g.gift.model
 if(model?.rarity_per_mille>0&&(!rare||model.rarity_per_mille<rare.rate))rare={title:g.gift.base_name,number:g.gift.number,model:model.name,rate:model.rarity_per_mille}
 const date=new Date(g.send_date*1000)
 if(date.getUTCFullYear()===2026){
 year++;months[date.getUTCMonth()]++
 if(g.text)notes++
 const u=g.sender_user
 if(!u)unknown++
 else senders.set(u.id,{name:u.first_name,count:(senders.get(u.id)?.count||0)+1})
 }
 }offset=p.next_offset
 }while(offset)}catch{reg=unique=ton=year=null}
 const features=[!!c.photo,!!c.username,!!c.bio,!!c.emoji_status_custom_emoji_id,!!c.personal_chat]
 const score=features.filter(Boolean).length*20
 const v={reg,unique,ton,year,features,score,level:1+Math.floor(score/20),date:new Date().toISOString().slice(0,10)}
 if(!await allowed(id))throw Error()
 db.prepare('UPDATE users SET result=? WHERE id=?').run(JSON.stringify(v),id)
 const top=[...senders.values()].sort((a,b)=>b.count-a.count)[0],peakCount=Math.max(...months)
 const detail=year==null?{}:{stars,unknown,notes,rare,senders:senders.size,leader:top?.name,top:top?.count,peak:months.indexOf(peakCount),peakCount}
 return {...v,...detail,rating:c.rating,id,name:u.first_name,link:'https://t.me/'+bot.username}
}
createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store')
 if(req.url==='/'||req.url==='/demo'){res.setHeader('Content-Type','text/html; charset=utf-8');return res.end(readFileSync('public/index.html'))}
 try{
 if(!bot||req.method!=='POST'||req.url!=='/profile')throw Error()
 let raw='';for await(const b of req){raw+=b;if(raw.length>16000)throw Error()}
 const u=auth(raw);if(!await allowed(u.id))throw Error()
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(await profile(u)))
 }catch{res.writeHead(403);res.end('{}')}
}).listen(+PORT,process.env.HOST||'127.0.0.1')
if(TOKEN&&APP_URL?.startsWith('https://')){
 bot=await api('getMe')
 for(;;)try{
 for(const x of await api('getUpdates',{offset:get('offset')||0,timeout:25,allowed_updates:['message','callback_query']})){
 try{await handle(x)}catch{if(x.message?.from.id===A)await send(A,'Ошибка Telegram. Проверь права и данные.').catch(()=>{})}
 set('offset',x.update_id+1)
 }
 }catch{await new Promise(r=>setTimeout(r,4000))}
}

