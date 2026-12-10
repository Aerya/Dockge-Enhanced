import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const fr=JSON.parse(readFileSync("frontend/src/lang/fr.json","utf8"));
import { createServer } from "vite";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const server = await createServer({ configFile: "frontend/vite.config.ts", server: { host: "127.0.0.1", port: 0, open: false }, plugins: [{
    name: "unified-map-fixture",
    resolveId(id) { if (id === "/__unified.js") return id; },
    load(id) {
        if (id !== "/__unified.js") return;
        return `import {createApp,h} from 'vue';import {createI18n} from 'vue-i18n';import Topology from '/src/pages/Topology.vue';import fr from '/src/lang/fr.json';import '/src/styles/main.scss';
const container={id:'same-id',name:'web',stack:'demo',service:'web',external:false,state:'running',mode:'bridge',networks:[],ports:[]};
const row={protocol:'tcp',family:4,localAddress:'172.18.0.2',localPort:50000,remoteAddress:'8.8.8.8',remotePort:443,state:'ESTABLISHED',scope:'public',firstSeen:Math.floor(Date.now()/1000)-15,lastSeen:Math.floor(Date.now()/1000),geo:{country:'FR',city:'Paris',latitude:48.8,longitude:2.3}};
const snapshot={capturedAt:Math.floor(Date.now()/1000),groups:[{key:'same-namespace',containers:[container],gluetun:false,status:'available',partial:false,connections:[row]}],unavailable:[],geoAvailable:true};
window.calls=[];window.available=true;const socket={on(){},off(){},emit(event,cb){cb({ok:true,config:{preferences:{groups:[]}}});}};
const app=createApp({data:()=>({username:'fixture',userAccess:{role:'admin'},agentList:{remote:{url:'https://example.test'}},agentStatusList:{'':'online',remote:'online'}}),methods:{getSocket(){return socket},endpointDisplayFunction(ep){return ep?'Serveur test':'NAS test'},emitAgent(ep,event,...args){window.calls.push({ep,event});const cb=args.at(-1);if(event==='topology:get')cb({ok:true,snapshot:{containers:[container],networks:[],capturedAt:'2026-12-10',unavailable:0}});else cb(window.available?{ok:true,enabled:true,settings:{enabled:false,includeGluetun:false},snapshot,historySnapshot:null,installation:{phase:'ready'}}:{ok:false});}},render(){return h(Topology,{ref:'topology'});}});
app.use(createI18n({legacy:false,locale:'fr',messages:{fr}}));app.component('router-link',{props:['to'],render(){return h('a',{href:this.to},this.$slots.default?.())}});window.vm=app.mount('#app');`;
    },
    configureServer(vite) { vite.middlewares.use((req,res,next)=>{if(req.url!=="/__unified")return next();res.setHeader("Content-Type","text/html");res.end('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="app"></div><script type="module" src="/__unified.js"></script>');}); },
}] });
let browser;
try {
    await server.listen();
    browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH});
    for (const theme of ['light','dark']) for (const width of [390,1280]) {
        const page=await browser.newPage({viewport:{width,height:1000},locale:"fr-FR",timezoneId:"Europe/Paris"});
        const errors=[];page.on('pageerror',error=>errors.push(error.message));
        await page.addInitScript(theme=>{document.addEventListener('DOMContentLoaded',()=>{document.documentElement.className=theme;},{once:true});},theme);
        await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__unified`);
        await page.locator('svg[role="img"]').waitFor();
        await page.locator('main > div select').nth(1).selectOption('*');
        await page.getByRole('checkbox',{name:'Serveur test',exact:true}).waitFor();
        await page.waitForFunction(()=>document.querySelectorAll('svg[role="img"]').length===1 && document.querySelector('.map-point text')?.textContent==='2');
        await page.locator('.map-point').click();
        await page.getByText('NAS test · demo · 1',{exact:true}).waitFor();
        await page.getByText('Serveur test · demo · 1',{exact:true}).waitFor();
        await page.getByRole('button',{name:'Zoom avant',exact:true}).click();
        const view=await page.locator('svg[role="img"]').getAttribute('viewBox');
        await page.getByRole('checkbox',{name:'Serveur test',exact:true}).uncheck();
        await page.waitForFunction(()=>document.querySelector('.map-point text')?.textContent==='1');
        assert.equal(await page.locator('svg[role="img"]').count(),1);
        assert.equal(await page.locator('svg[role="img"]').getAttribute('viewBox'),view);
        await page.getByRole('checkbox',{name:'Serveur test',exact:true}).check();
        await page.waitForFunction(()=>document.querySelector('.map-point text')?.textContent==='2');
        if(process.env.MAP_SCREENSHOT_DIR){
            await page.evaluate(()=>window.scrollTo(0,0));
            const graph=await page.locator('.network-map').first().boundingBox();
            await page.setViewportSize({width,height:Math.ceil(graph.y+graph.height)+1});
            const main=await page.locator('main').boundingBox();const box=await page.locator('.network-map').first().boundingBox();
            await page.screenshot({path:process.env.MAP_SCREENSHOT_DIR+'/cartographie-'+theme+'-'+width+'.png',clip:{x:main.x,y:main.y,width:main.width,height:box.y+box.height-main.y}});
            await page.setViewportSize({width,height:1000});
        }
        // Empty history must leave the period selector accessible so users can return to live data.
        await page.locator('.connection-filters select').first().selectOption('history');
        await page.getByText(fr.networkMap.noSelectedData,{exact:true}).waitFor();
        await page.locator('.connection-filters select').first().selectOption('live');
        await page.locator('svg[role="img"]').waitFor();
        await page.evaluate(async()=>{window.available=false;window.vm.agentStatusList.remote='offline';await window.vm.$nextTick();});
        await page.waitForFunction(()=>document.querySelector('.map-point text')?.textContent==='1');
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth+1),true);
        assert.deepEqual(errors,[]);

        console.log('Unified map browser passed: '+theme+' '+width+'px');
        await page.close();
    }
} finally { await browser?.close();await server.close(); }
