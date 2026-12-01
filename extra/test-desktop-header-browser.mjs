// Geometry regression using the actual header template, styles, translations and controls.
// PLAYWRIGHT_MODULE can point to an external installation; no app dependency is needed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parse } from "@vue/compiler-sfc";
import { compileString } from "sass";
import { createServer } from "vite";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const source = process.env.LAYOUT_BASELINE
    ? execFileSync("git", ["show", `${process.env.LAYOUT_BASELINE}:frontend/src/layouts/Layout.vue`], { encoding: "utf8" })
    : readFileSync("frontend/src/layouts/Layout.vue", "utf8");
const component = parse(source).descriptor;
const template = component.template.content.match(/<header v-if="! \$root.isMobile"[\s\S]*?<\/header>/)[0];
const css = compileString('@import "vars.scss"; @import "shared.scss";\n' + component.styles[0].content, {
    loadPaths: ["node_modules", "frontend/src/styles"], logger: { warn() {} },
}).css;
const server = await createServer({ configFile: "frontend/vite.config.ts", logLevel: "error", server: { host: "127.0.0.1", port: 0 }, plugins: [{
    name: "desktop-header-fixture",
    resolveId(id) { if (id === "/__header.js") return id; },
    load(id) {
        if (id !== "/__header.js") return;
        return `import {createApp,h,nextTick} from 'vue';
import {compile} from 'vue/dist/vue.esm-bundler.js';
import {createI18n} from 'vue-i18n';
import {library} from '@fortawesome/fontawesome-svg-core';
import {fas} from '@fortawesome/free-solid-svg-icons';
import {FontAwesomeIcon} from '@fortawesome/vue-fontawesome';
import GlobalSearch from '/src/components/GlobalSearch.vue';
import SystemStatsBar from '/src/components/SystemStatsBar.vue';
import '/src/styles/main.scss'; import '/src/styles/compact.scss';
${["en", "fr", "de", "es", "zh-CN"].map((lang,i)=>`import lang${i} from '/src/lang/${lang}.json';`).join('\n')}
library.add(fas);
const i18n=createI18n({legacy:true,locale:'en',fallbackLocale:'en',messages:{en:lang0,fr:lang1,de:lang2,es:lang3,'zh-CN':lang4},missingWarn:false,fallbackWarn:false});
const app=createApp({components:{GlobalSearch,SystemStatsBar},render:compile(${JSON.stringify(template)}),
data:()=>({loggedIn:true,isMobile:false,userAccess:{role:'admin'},username:'demo',usernameFirstChar:'D',theme:'light',
localInstanceName:'Demo instance with a deliberately very long name',localInstanceHost:'demo.invalid',
showHeaderStats:false,selfUpdateBannerVisible:false,hasNewVersion:false,selfUpdate:{automatic:true},selfUpdateActive:false,selfUpdateFailed:false,selfUpdateDeferred:false,
systemStats:{cpu:12,ram:{percent:25},disks:[]},kulaUrl:'',dozzleUrl:'',powerWatchUrl:'',powerWatchSnapshot:null,powerWatchHubUrl:'',hidden:[]}),
methods:{navigationVisible(key){return !this.hidden.includes(key)},toggleTheme(){},scanFolder(){},logout(){}}});
app.use(i18n); app.config.globalProperties.$route={path:'/'};
app.component('FontAwesomeIcon',FontAwesomeIcon);
app.component('RouterLink',{props:['to'],setup:(p,{slots})=>()=>h('a',{href:p.to,class:{active:p.to==='/'}},slots.default?.())});
const vm=app.mount('#app');
window.configure=async options=>{i18n.global.locale=options.locale||'en';Object.assign(vm,options);document.body.classList.toggle('compact-interface',!!options.compact);await nextTick()};
window.ready=true;`;
    },
    configureServer(vite) { vite.middlewares.use((req,res,next)=>{
        if(req.url!=="/__header") return next();
        res.setHeader("Content-Type","text/html");
        res.end(`<style>${css}</style><div id="app"></div><script type="module" src="/__header.js"></script>`);
    }); },
}] });
let browser;
try {
    await server.listen();
    browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium"});
    const page = await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__header`);
    await page.waitForLoadState("networkidle");
    await page.waitForFunction(()=>window.ready);
    for (const locale of ["en","fr","de","es","zh-CN"]) {
        for (const width of [768,1024,1366,1500,1501,1680,1720,1887,1920,2560]) {
            await page.setViewportSize({width,height:900});
            for (const compact of [false,true]) {
                await page.evaluate(options=>window.configure(options),{locale,compact,showHeaderStats:true,selfUpdateBannerVisible:true});
                const result=await page.evaluate(()=>{
                    const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,height:r.height,cy:r.top+r.height/2}};
                    const overlap=(a,b)=>a.left<b.right-1&&a.right>b.left+1&&a.top<b.bottom-1&&a.bottom>b.top+1;
                    const brand=rect(document.querySelector('.desktop-brand'));
                    const items=[...document.querySelectorAll('.desktop-nav > li')].map(rect);
                    const title=document.querySelector('.desktop-brand .title');const range=document.createRange();range.selectNodeContents(title);
                    return {overflow:document.documentElement.scrollWidth>innerWidth,titleLines:range.getClientRects().length,
                        overlap:items.some((a,i)=>overlap(a,brand)||items.slice(i+1).some(b=>overlap(a,b))),
                        aligned:items.every((a,i)=>items.slice(i+1).every(b=>a.top>=b.bottom||a.bottom<=b.top||Math.abs(a.cy-b.cy)<1)),
                        separate:document.querySelector('a[href="/apps"]').parentElement!==document.querySelector('a[href="/service-links"]').parentElement,
                        brandVisible:brand.left>=0&&brand.right<=innerWidth};
                });
                assert.deepEqual(result,{overflow:false,titleLines:1,overlap:false,aligned:true,separate:true,brandVisible:true},`${locale} ${width}px compact=${compact}`);
            }
        }
        console.log(`PASS ${locale}: 10 widths, classic/compact, long instance name, stats and update banner`);
    }
    await page.setViewportSize({width:1887,height:900});
    await page.evaluate(()=>window.configure({locale:'en',compact:false,showHeaderStats:false,selfUpdateBannerVisible:false}));
    if(process.env.HEADER_SCREENSHOT){await page.locator('.desktop-header').screenshot({path:process.env.HEADER_SCREENSHOT});}
    for(const role of ['admin','user','restricted']) {
        await page.evaluate(role=>window.configure({userAccess:{role},hidden:[]}),role);
        assert.equal(await page.locator('a[href="/apps"]').count(),role==='admin'?1:0);
        assert.equal(await page.locator('a[href="/service-links"]').count(),role==='restricted'?0:1);
    }
    await page.evaluate(()=>window.configure({userAccess:{role:'admin'},hidden:['services']}));
    assert.equal(await page.locator('a[href="/service-links"]').count(),0);
    assert.equal(await page.locator('a[href="/apps"]').count(),1);
    await page.evaluate(()=>window.configure({hidden:['apps']}));
    assert.equal(await page.locator('a[href="/service-links"]').count(),1);
    assert.equal(await page.locator('a[href="/apps"]').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS roles and independent navigation preferences');
} finally { await browser?.close(); await server.close(); }
