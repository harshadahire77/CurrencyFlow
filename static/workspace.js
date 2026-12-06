(async () => {
    'use strict';
    const $ = id => document.getElementById(id);
    const page = document.body.dataset.page;
    const home = new URL('/', location.origin).href;
    const overview = new URL('/dashboard.html', location.origin).href;
    const oldRoutes = {converter:'converter', 'exchange-history':'exchange-rates', 'exchange-rates':'exchange-rates', 'saved-pairs':'saved-pairs', 'conversion-history':'conversion-history', 'rate-alerts':'rate-alerts', 'account-settings':'account-settings'};
    // Preserve old bookmarks without keeping the old scrolling dashboard.
    if (page === 'dashboard' && Object.hasOwn(oldRoutes, location.hash.slice(1))) {
        location.replace('/' + oldRoutes[location.hash.slice(1)] + '.html');
        return;
    }
    function status(id, message = '', error = false) {
        const el = $(id); if (!el) return;
        el.textContent = message; el.dataset.error = String(error);
    }
    const fmt = (n, digits = 2) => Number(n).toLocaleString('en-IN', {minimumFractionDigits:digits, maximumFractionDigits:digits});
    const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
    function action(label, fn, errorId, cls = '') {
        const b = el('button',label,'wf-btn '+cls); b.type = 'button';
        b.addEventListener('click',async () => { b.disabled=true; try { await fn(); } catch(e) { status(errorId,e.message,true); } finally { b.disabled=false; } });
        return b;
    }
    function pairUrl(file, from, to) { return '/'+file+'.html?'+new URLSearchParams({from,to}); }
    function link(label, href) { const a=el('a',label,'wf-btn'); a.href=href; return a; }
    function loadScript(src,key) { return new Promise((resolve,reject)=>{ const s=document.createElement('script'); s.src=src; s.crossOrigin='anonymous'; if(key) s.dataset.clerkPublishableKey=key; s.onload=resolve; s.onerror=()=>reject(new Error('Unable to load Clerk SDK.')); document.head.append(s); }); }
    let clerk, owner, sessionId;
    const active=()=>Boolean(owner && clerk?.user?.id===owner && clerk?.session?.id===sessionId);
    async function api(path, params={}, method='GET') {
        if(!active()) throw new Error('Please sign in again.');
        const token=await clerk.session.getToken();
        if(!token || !active()) throw new Error('Please sign in again.');
        const url=new URL(path,location.origin), form=new URLSearchParams(params);
        const headers={Accept:'application/json',Authorization:`Bearer ${token}`};
        const options={method,headers,cache:'no-store',credentials:'same-origin'};
        if(method==='GET') url.search=form.toString();
        else {headers['Content-Type']='application/x-www-form-urlencoded';options.body=form.toString();}
        const response=await fetch(url,options);
        const data=await response.json().catch(()=>null);
        if(!active()) throw new Error('Account changed. Please sign in again.');
        if(!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
        if(data===null) throw new Error('The server returned an invalid response.');
        return data;
    }
    async function populatePair(from,to, useQuery=true) {
        const params=new URLSearchParams(location.search);
        const desired=[useQuery?params.get('from')||'USD':'USD',useQuery?params.get('to')||'INR':'INR'];
        let codes;
        const names=new Intl.DisplayNames(['en'],{type:'currency',fallback:'code'});
        try { const d=await api('/api/rates'); codes=[...new Set([d.base,...Object.keys(d.rates||{})])].filter(c=>typeof c==='string'&&/^[A-Z]{3}$/.test(c)).sort(); if(!codes.length) throw Error('No currency codes returned.'); }
        catch(e) { codes=['USD','INR']; console.warn('Currency list unavailable:',e.message); }
        for(const [i,s] of [from,to].entries()) {
            s.replaceChildren(...codes.map(code=>new Option(`${code} — ${names.of(code)}`,code)));
            s.value=codes.includes(desired[i])?desired[i]:codes.includes(i===0?'USD':'INR')?(i===0?'USD':'INR'):codes[0];
        }
    }
    async function initOverview(){
        try {const s=await api('/api/stats'); $('savedPairsCount').textContent=Number(s.savedPairs).toLocaleString('en-IN'); $('totalConversionsCount').textContent=Number(s.totalConversions).toLocaleString('en-IN');status('overviewStatus');}
        catch(e){status('overviewStatus',e.message,true);}
    }
    async function initConverter(){
        const from=$('fromCurrency'),to=$('toCurrency'),amount=$('amount'),convert=$('convertBtn'),save=$('savePairBtn');
        let busy=false,saving=false,ready=false,favorites=[];
        convert.disabled=save.disabled=true;
        await populatePair(from,to);
        convert.disabled=false;
        function updateSave(){
            const exists=favorites.some(p=>p.from===from.value&&p.to===to.value);
            save.disabled=saving||!ready||exists||from.value===to.value;
            save.textContent=exists?'Pair saved':'Save this pair';
            status('saveStatus',!ready?'Connecting saved pairs…':exists?'Saved to your account.':from.value===to.value?'Choose two different currencies to save.':'Save this currency pair for later.');
        }
        async function refreshPairs(){try { favorites=await api('/api/favorites');ready=true;updateSave(); } catch(e){ready=false;updateSave();status('saveStatus',e.message,true);} }
        function selectionChanged(){ $('result').textContent='—';status('rateText','Click Convert currency to calculate and record the result.');$('trendLink').href=pairUrl('exchange-rates',from.value,to.value);updateSave(); }
        from.addEventListener('change',selectionChanged);to.addEventListener('change',selectionChanged);amount.addEventListener('input',selectionChanged);
        $('swapBtn').addEventListener('click',()=>{[from.value,to.value]=[to.value,from.value];selectionChanged();});
        $('convertForm').addEventListener('submit',async e=>{
            e.preventDefault();if(busy)return;const n=Number(amount.value),f=from.value,t=to.value;
            if(!amount.value.trim()||!Number.isFinite(n)||n<0||n>1e12){status('rateText','Enter an amount between 0 and 1 trillion.',true);return;}
            busy=true;convert.disabled=true;convert.textContent='Converting…';status('rateText','Fetching exchange rate…');
            try{const d=await api('/api/convert',{from:f,to:t,amount:n},'POST');if(from.value===f&&to.value===t&&Number(amount.value)===n){$('result').textContent=`${fmt(d.result)} ${t}`;status('rateText',`1 ${f} = ${fmt(d.rate,6)} ${t} · ${d.saved?'Saved to history':'Not saved'}`);}}
            catch(e){$('result').textContent='—';status('rateText',e.message,true);}
            finally{busy=false;convert.disabled=false;convert.textContent='Convert currency';}
        });
        save.addEventListener('click',async()=>{if(saving||!ready||save.disabled)return;saving=true;save.disabled=true;try{await api('/api/favorites/add',{from:from.value,to:to.value},'POST');await refreshPairs();}catch(e){status('saveStatus',e.message,true);}finally{saving=false;save.disabled=!ready||from.value===to.value||favorites.some(p=>p.from===from.value&&p.to===to.value);}});
        selectionChanged();await refreshPairs();
    }
    async function initRates(){
        const from=$('fromCurrency'),to=$('toCurrency'),period=$('chartDays'),canvas=$('rateChart'),ctx=canvas.getContext('2d');
        let points=[],seq=0,selected=-1;
        const pad={l:92,r:26,t:20,b:40};
        await populatePair(from,to);
        function geometry(){const w=canvas.width,h=canvas.height,cw=w-pad.l-pad.r,ch=h-pad.t-pad.b;let low=Math.min(...points.map(p=>p.rate)),high=Math.max(...points.map(p=>p.rate));const margin=(high-low||Math.abs(high)*.01||1)*.12;low-=margin;high+=margin;const t0=Date.parse(points[0].date),t1=Date.parse(points.at(-1).date),timeAxis=Number.isFinite(t0)&&Number.isFinite(t1)&&t1>t0&&points.every(p=>Number.isFinite(Date.parse(p.date)));return {w,h,cw,ch,low,high,x:i=>pad.l+(timeAxis?(Date.parse(points[i].date)-t0)/(t1-t0):i/(points.length-1))*cw,y:r=>pad.t+ch-(r-low)/(high-low)*ch};}
        function draw(){ctx.clearRect(0,0,canvas.width,canvas.height);if(points.length<2)return;const g=geometry(),dark=document.documentElement.dataset.theme==='dark';ctx.font='13px Segoe UI, Arial';ctx.fillStyle=dark?'#a7a9b0':'#737373';ctx.textAlign='right';ctx.lineWidth=1;for(let i=0;i<=5;i++){let y=pad.t+g.ch*i/5;ctx.beginPath();ctx.setLineDash([4,4]);ctx.strokeStyle=dark?'#33363d':'#e5e7eb';ctx.moveTo(pad.l,y);ctx.lineTo(g.w-pad.r,y);ctx.stroke();ctx.fillText((g.high-(g.high-g.low)*i/5).toPrecision(6),pad.l-8,y+4);}ctx.setLineDash([]);function trace(){points.forEach((p,i)=>i?ctx.lineTo(g.x(i),g.y(p.rate)):ctx.moveTo(g.x(i),g.y(p.rate)));}ctx.beginPath();trace();ctx.lineTo(g.x(points.length-1),pad.t+g.ch);ctx.lineTo(g.x(0),pad.t+g.ch);ctx.closePath();const gradient=ctx.createLinearGradient(0,pad.t,0,g.h);gradient.addColorStop(0,'rgba(81,157,240,.18)');gradient.addColorStop(1,'rgba(81,157,240,0)');ctx.fillStyle=gradient;ctx.fill();ctx.beginPath();trace();ctx.strokeStyle='#519df0';ctx.lineWidth=2.5;ctx.lineJoin='round';ctx.stroke();ctx.fillStyle=dark?'#a7a9b0':'#737373';ctx.textAlign='center';for(const i of new Set([0,Math.floor(points.length/2),points.length-1])){const d=new Date(points[i].date);ctx.fillText(Number.isNaN(d.getTime())?points[i].date:d.toLocaleDateString('en-IN',{day:'numeric',month:'short',timeZone:'UTC'}),g.x(i),g.h-12);}if(selected>=0&&selected<points.length){const x=g.x(selected),y=g.y(points[selected].rate);ctx.beginPath();ctx.strokeStyle='#519df0';ctx.lineWidth=1;ctx.moveTo(x,pad.t);ctx.lineTo(x,pad.t+g.ch);ctx.stroke();ctx.beginPath();ctx.arc(x,y,4,0,2*Math.PI);ctx.fillStyle='#519df0';ctx.fill();}}
        async function load(){const id=++seq,f=from.value,t=to.value;points=[];selected=-1;draw();$('chartPair').textContent=`${f} / ${t}`;$('converterLink').href=pairUrl('converter',f,t);$('chartInfo').textContent='';$('chartHover').textContent='Move your pointer over the chart to inspect a date.';if(f===t){status('historySummary','Choose two different currencies.');return;}status('historySummary','Loading exchange rate history…');try{const d=await api('/api/chart',{from:f,to:t,days:period.value});if(id!==seq)return;points=(d.points||[]).map(p=>({date:String(p.date??p.label??p.timestamp??''),rate:Number(p.rate??p.value??p.y)})).filter(p=>Number.isFinite(p.rate));points.sort((a,b)=>a.date.localeCompare(b.date));if(points.length<2)throw Error('Historical data is unavailable for this period.');draw();const first=points[0].rate,last=points.at(-1).rate,change=first?(last-first)/first*100:0;status('historySummary',`1 ${f}: ${fmt(first,4)} → ${fmt(last,4)} ${t} (${change>=0?'+':''}${change.toFixed(2)}%)`);$('chartInfo').textContent=`${d.source||'Rate provider'} · Low ${fmt(Math.min(...points.map(p=>p.rate)),6)} · High ${fmt(Math.max(...points.map(p=>p.rate)),6)}`;}catch(e){if(id===seq){points=[];draw();status('historySummary',e.message,true);}}}
        for(const input of [from,to,period])input.addEventListener('change',load);
        canvas.addEventListener('pointermove',e=>{if(points.length<2)return;const rect=canvas.getBoundingClientRect();if(!rect.width)return;const x=(e.clientX-rect.left)*canvas.width/rect.width,g=geometry();selected=points.reduce((best,_,i)=>Math.abs(g.x(i)-x)<Math.abs(g.x(best)-x)?i:best,0);const p=points[selected];$('chartHover').textContent=`${p.date}: 1 ${from.value} = ${fmt(p.rate,6)} ${to.value}`;draw();});
        canvas.addEventListener('pointerleave',()=>{selected=-1;draw();$('chartHover').textContent='Move your pointer over the chart to inspect a date.';});
        new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});await load();
    }
    async function initPairs(){
        async function refresh(){const list=$('pairsList');try{const pairs=await api('/api/favorites');list.replaceChildren();status('pairsStatus',pairs.length?`${pairs.length} saved pair${pairs.length===1?'':'s'}.`:'No saved pairs yet. Add one from the converter.');for(const p of pairs){const row=el('div',null,'wf-listrow'),actions=el('div',null,'wf-actions');actions.append(link('Use pair',pairUrl('converter',p.from,p.to)),link('View trends',pairUrl('exchange-rates',p.from,p.to)),action('Remove',async()=>{await api('/api/favorites/remove',{from:p.from,to:p.to},'POST');await refresh();},'pairsStatus','wf-danger'));row.append(el('strong',`${p.from} / ${p.to}`),actions);list.append(row);}}catch(e){list.replaceChildren();status('pairsStatus',e.message,true);}}
        await refresh();
    }
    async function initHistory(){
        let history=[];const search=$('historySearch'),body=$('historyRows'),table=$('historyTable'),exportBtn=$('exportCsv'),clearBtn=$('clearHistory');
        const filtered=()=>history.filter(r=>`${r.from} ${r.to} ${r.amount} ${r.result} ${r.rate} ${r.time}`.toLowerCase().includes(search.value.trim().toLowerCase()));
        function render(){const rows=filtered();body.replaceChildren();table.hidden=!rows.length;exportBtn.disabled=!rows.length;clearBtn.disabled=!history.length;status('historyStatus',rows.length?`${rows.length} recent conversion${rows.length===1?'':'s'} shown.`:history.length?'No matching conversions.':'No conversions yet.');for(const r of rows){const tr=el('tr');for(const v of [`${r.from} → ${r.to}`,`${fmt(r.amount)} ${r.from}`,`${fmt(r.result)} ${r.to}`,fmt(r.rate,6),String(r.time||'').slice(0,19)])tr.append(el('td',v));body.append(tr);}}
        async function refresh(){try{history=await api('/api/history');render();}catch(e){history=[];render();status('historyStatus',e.message,true);}}
        search.addEventListener('input',render);
        exportBtn.addEventListener('click',()=>{const rows=[['From','To','Amount','Result','Rate','Time'],...filtered().map(r=>[r.from,r.to,r.amount,r.result,r.rate,r.time])];const quote=v=>'"'+String(v??'').replace(/"/g,'""')+'"';const url=URL.createObjectURL(new Blob([rows.map(r=>r.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=el('a');a.href=url;a.download='currencyflow-history.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);});
        clearBtn.addEventListener('click',async()=>{if(!confirm('Clear all conversion history for your account?'))return;clearBtn.disabled=true;try{await api('/api/history/clear',{},'POST');await refresh();}catch(e){clearBtn.disabled=!history.length;status('historyStatus',e.message,true);}});await refresh();
    }
    async function initAlerts(){
        const from=$('alertFrom'),to=$('alertTo'),email=$('alertEmail'),create=$('createAlert'),list=$('alertsList');let seq=0,editing=false;create.disabled=true;await populatePair(from,to,false);
        async function refresh(){const id=++seq;try{const d=await api('/api/alerts');if(id!==seq)return;email.disabled=!d.emailConfigured;if(email.disabled)email.checked=false;status('emailStatus',d.emailConfigured?'Email notifications are configured.':'Email not configured; in-app alerts still work.');list.replaceChildren();status('alertsStatus',d.alerts.length?`${d.alerts.length} alert${d.alerts.length===1?'':'s'}.`:'No alerts yet.');for(const a of d.alerts){const row=el('div',null,'wf-listrow'),desc=el('div');desc.append(el('strong',`${a.from} / ${a.to} · ${a.direction==='ABOVE'?'≥':'≤'} ${a.target}`),el('p',`${a.status}${a.observed==null?'':` · ${fmt(a.observed,6)} on ${a.date}`} · Email: ${a.emailStatus}`,'wf-muted'));row.append(desc,action('Remove',async()=>{await api('/api/alerts/remove',{id:a.id},'POST');await refresh();},'alertsStatus','wf-danger'));list.append(row);}}catch(e){if(id===seq)status('alertsStatus',e.message,true);}}
        $('alertForm').addEventListener('submit',async e=>{e.preventDefault();if(editing)return;const target=Number($('alertTarget').value);if(!Number.isFinite(target)||target<=0||target>1e12||from.value===to.value){status('alertsStatus','Choose different currencies and a positive target rate.',true);return;}editing=true;create.disabled=true;try{await api('/api/alerts/add',{from:from.value,to:to.value,target,direction:$('alertDirection').value,email:email.checked},'POST');await refresh();}catch(e){status('alertsStatus',e.message,true);}finally{editing=false;create.disabled=false;}});
        await refresh();create.disabled=false;setInterval(()=>{if(active()&&!document.hidden&&!editing)refresh();},30000);
    }
    function initAccount(){const u=clerk.user,name=u.fullName||u.firstName||u.username||'CurrencyFlow user';$('accountName').textContent=name;$('accountEmail').textContent=u.primaryEmailAddress?.emailAddress||'';$('accountAvatar').textContent=name.charAt(0).toUpperCase();$('profileBtn').addEventListener('click',()=>clerk.openUserProfile());$('accountLogout').addEventListener('click',signOut);}
    let signingOut = false;

async function signOut(event) {
    event?.preventDefault();

    if (signingOut) return;

    signingOut = true;

    const buttons = [
        $('logoutBtn'),
        $('accountLogout')
    ].filter(Boolean);

    buttons.forEach(button => {
        button.disabled = true;
    });

    try {
        await clerk.signOut({
            redirectUrl: home
        });

        $('dashboardContent').hidden = true;

        location.replace(home);

    } catch (error) {
        console.error("Sign out failed:", error);

        signingOut = false;

        if (!clerk.user || !clerk.session) {
            $('dashboardContent').hidden = true;
            location.replace(home);
            return;
        }

        buttons.forEach(button => {
            button.disabled = false;
        });

        alert("Sign out failed. Please try again.");
    }
}
    try{
        const key=window.CURRENCYFLOW_CLERK_KEY;
        if(typeof key!=='string'||!/^pk_(test|live)_[A-Za-z0-9_+/=-]+$/.test(key))throw Error('Missing Clerk publishable key.');
        const decoded=atob(key.split('_').slice(2).join('_').replace(/-/g,'+').replace(/_/g,'/'));
        if(!decoded.endsWith('$'))throw Error('Invalid Clerk publishable key.');
        const domain=decoded.slice(0,-1);
        if(!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]+$/i.test(domain))throw Error('Invalid Clerk domain.');
        await loadScript(`https://${domain}/npm/@clerk/ui@1/dist/ui.browser.js`);
        await loadScript(`https://${domain}/npm/@clerk/clerk-js@6/dist/clerk.browser.js`,key);
        clerk=window.Clerk;
        await clerk.load({ui:{ClerkUI:window.__internal_ClerkUICtor},signInForceRedirectUrl:overview,signUpForceRedirectUrl:overview,afterSignOutUrl:home});
        if(!clerk.user||!clerk.session){location.replace(home);return;}
        owner=clerk.user.id;sessionId=clerk.session.id;
        // Verify that the Java backend accepts this session before revealing the workspace.
        const check=await api('/api/clerk-check');
        if(check.authenticated!==true || check.userId!==owner) throw Error('The backend could not verify your account.');
        clerk.addListener(() => {
    if (signingOut || active()) return;

    $('dashboardContent').hidden = true;

    if (!clerk.user || !clerk.session) {
        location.replace(home);
    } else {
        location.reload();
    }
});
        clerk.mountUserButton($('userButton'));
        $('logoutBtn').addEventListener('click',signOut);
        $('menuToggle').addEventListener('click',()=>{const open=$('workspaceSidebar').classList.toggle('open');$('menuToggle').setAttribute('aria-expanded',String(open));});
        $('authStatus').hidden=true;$('dashboardContent').hidden=false;
        if(page==='dashboard'){$('welcomeName').textContent=clerk.user.firstName?`Welcome back, ${clerk.user.firstName}.`:'Welcome back.';await initOverview();}
        else if(page==='converter')await initConverter();
        else if(page==='exchange-rates')await initRates();
        else if(page==='saved-pairs')await initPairs();
        else if(page==='conversion-history')await initHistory();
        else if(page==='rate-alerts')await initAlerts();
        else if(page==='account-settings')initAccount();
    }catch(e){console.error('CurrencyFlow workspace:',e);$('dashboardContent').hidden=true;$('authStatus').hidden=false;status('authStatus',e.message||'Could not load your workspace.',true);$('authStatus').append(document.createElement('br'),link('Return to home','/'));}
})();
