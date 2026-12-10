import assert from "node:assert/strict";
import { createServer } from "vite";
import { readFileSync } from "node:fs";
const fr=JSON.parse(readFileSync('frontend/src/lang/fr.json','utf8'));
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const server = await createServer({ configFile: "frontend/vite.config.ts", server: { host: "127.0.0.1", port: 0, open: false }, plugins: [{
    name: "portabase-panel-fixture",
    resolveId(id) { if (id === "/__backup-panels.js") return id; },
    load(id) {
        if (id !== "/__backup-panels.js") return;
        return `import {createApp,h} from 'vue';import {createI18n} from 'vue-i18n';import {createRouter,createMemoryHistory} from 'vue-router';import {FontAwesomeIcon} from '@fortawesome/vue-fontawesome';import {library} from '@fortawesome/fontawesome-svg-core';import {faDatabase} from '@fortawesome/free-solid-svg-icons';import Zerobyte from '/src/components/backup/BackupZerobyte.vue';import Portabase from '/src/components/backup/BackupPortabase.vue';import fr from '/src/lang/fr.json';import '/src/styles/main.scss';
library.add(faDatabase);const router=createRouter({history:createMemoryHistory(),routes:[{path:'/',component:{render(){return null}}},{path:'/compose',component:{render(){return null}}}]});
const app=createApp({data:()=>({composeTemplate:'',envTemplate:''}),render(){return h('main',{style:'padding:20px;max-width:1600px;margin:auto'},[h(Zerobyte),h(Portabase)]);}});app.component('FontAwesomeIcon',FontAwesomeIcon);app.use(router);app.use(createI18n({legacy:false,locale:'fr',messages:{fr}}));window.vm=app.mount('#app');`;
    },
    configureServer(vite) { vite.middlewares.use((req,res,next)=>{if(req.url!=="/__backup-panels")return next();res.setHeader("Content-Type","text/html");res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div><script type="module" src="/__backup-panels.js"></script>');}); },
}] });
let browser;
try {
    await server.listen();browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
    for (const theme of ['light','dark']) for (const width of [390,1280]) {
        const page=await browser.newPage({viewport:{width,height:1000},locale:"fr-FR",timezoneId:"Europe/Paris"});
        const errors=[];page.on('pageerror',error=>errors.push(error.message));
        let saved={enabled:false,url:'',hasApiKey:false,timeoutSeconds:900,bindings:[]};let failDisable=false;const posts=[];
        await page.addInitScript(theme=>{document.addEventListener('DOMContentLoaded',()=>{document.documentElement.className=theme;},{once:true});},theme);
        await page.route('**/api/watcher/**',async route=>{
            const req=route.request(),path=new URL(req.url()).pathname;let result={ok:true,data:[]};
            if(path.endsWith('/portabase/settings')){
                if(req.method()==='POST'){
                    const body=req.postDataJSON();posts.push(body);
                    if(failDisable&&!body.enabled)result={ok:false,message:'portabase.requestFailed'};
                    else {saved={...saved,...body,hasApiKey:!!body.apiKey||saved.hasApiKey};delete saved.apiKey;result.data=saved;}
                }else result.data=saved;
            }else if(path.endsWith('/portabase/stacks'))result.data=['demo'];
            else if(path.endsWith('/zerobyte/managed'))result.data={installed:false,running:false,url:'',localMounts:[],destinationMounts:[]};
            else if(path.endsWith('/zerobyte/settings'))result.data={enabled:false,url:'',hasApiKey:false};
            else if(path.endsWith('/zerobyte/workflows'))result.data={workflows:[],active:null,events:[]};
            await route.fulfill({contentType:'application/json',body:JSON.stringify(result)});
        });
        await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__backup-panels`);
        const portabase=page.locator('section[aria-label="Portabase"]');const toggle=portabase.getByRole('switch');
        await page.waitForFunction(()=>!document.querySelector('#portabase-enabled')?.disabled);
        assert.equal(await toggle.isChecked(),false);assert.equal(await page.locator('#portabase-content').count(),0);
        const headings=await page.locator('h5.settings-subheading').evaluateAll(elements=>elements.map(el=>({font:getComputedStyle(el).fontSize,line:getComputedStyle(el).lineHeight,icon:!!el.querySelector('svg[data-icon="database"]'),padding:getComputedStyle(el.closest('section')).padding})));
        assert.equal(headings.length,2);assert.deepEqual(headings[0],headings[1]);assert.equal(headings[0].icon,true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        if(process.env.PANEL_SCREENSHOT_DIR)await page.locator('main').screenshot({path:process.env.PANEL_SCREENSHOT_DIR+'/portabase-panneaux-'+theme+'-'+width+'.png'});
        await toggle.check();await page.locator('#portabase-url').waitFor();assert.equal(posts.length,0);
        await portabase.locator('a[href="https://github.com/Portabase/portabase"]').waitFor();
        await portabase.getByRole('button',{name:fr.portabase.installNew,exact:true}).click();
        await page.locator('#portabase-install-url').waitFor();
        await portabase.getByRole('button',{name:fr.portabase.installNew,exact:true}).click();
        await page.locator('#portabase-url').fill('https://portabase.example.test');await page.locator('#portabase-key').fill('fixture-key');
        if(process.env.PANEL_SCREENSHOT_DIR)await page.locator('main').screenshot({path:process.env.PANEL_SCREENSHOT_DIR+'/portabase-ouvert-'+theme+'-'+width+'.png'});
        await portabase.getByRole('button',{name:fr.portabase.save,exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('#portabase-enabled').disabled);
        assert.equal(saved.enabled,true);
        await page.locator('#portabase-url').fill('unfinished draft');await page.locator('#portabase-key').fill('unsaved-key');
        await toggle.uncheck();await page.locator('#portabase-content').waitFor({state:'detached'});
        assert.equal(saved.enabled,false);assert.equal(posts.at(-1).url,'https://portabase.example.test');assert.equal(posts.at(-1).apiKey,undefined);
        await toggle.check();await page.locator('#portabase-key').fill('fixture-key');await portabase.getByRole('button',{name:fr.portabase.save,exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('#portabase-enabled').disabled);
        failDisable=true;await toggle.uncheck();await portabase.getByRole('alert').waitFor();assert.equal(await toggle.isChecked(),true);assert.equal(saved.enabled,true);
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[]);
        console.log('Portabase/Zerobyte visual and toggle checks passed: '+theme+' '+width+'px');await page.close();
    }
}finally{await browser?.close();await server.close();}
