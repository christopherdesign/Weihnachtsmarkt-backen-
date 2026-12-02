// Exact packaged release tested with mobile touch/viewport emulation.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const root=join(__dirname,'..'),origin='https://wm-layout-test.example';
const path='/mobile-releases/10.5.6-transition.3/';
const files=new Set(['index.html','app1.txt','app2.txt','app3.txt','app4.txt','app5.txt','reservations-ui.txt','reservations.js','startup-checkpoint.js','style.css']);
test('shopping layout fits 320–650 CSS px and status/navigation remain visible after scrolling',{timeout:60000},async()=>{
 const browser=await chromium.launch();
 try{
  for(const width of [320,360,390,412,480,650]){
   const height=780,ctx=await browser.newContext({isMobile:true,hasTouch:true,viewport:{width,height},deviceScaleFactor:2,serviceWorkers:'block'});
   await ctx.route('**/*',route=>{
    const u=new URL(route.request().url()),file=u.pathname.slice(path.length);
    if(u.origin!==origin||!u.pathname.startsWith(path)||!files.has(file))return route.abort();
    return route.fulfill({body:readFileSync(join(root,path.slice(1),file)),contentType:file.endsWith('.html')?'text/html':file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/plain'});
   });
   const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin+path+'index.html');
   await page.locator('#updateSafetyStatus').waitFor({state:'hidden'});
   await page.locator('[data-page="shop"]').tap();
   await page.locator('#fullShopList .shopitem').first().waitFor();
   const geometry=()=>page.evaluate(()=>{
    const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
    return {viewport:innerWidth,height:innerHeight,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,
      nav:rect(document.querySelector('.tabs')),status:rect(document.querySelector('header .sync')),
      controls:[...document.querySelectorAll('#shop input:not([hidden]),#shop select,#fullShopList .stepper button,#fullShopList .del,.tabs .tab')].filter(el=>el.getClientRects().length).map(el=>({id:el.id||el.className||el.dataset.action,...rect(el)}))};
   });
   for(const selector of ['#fullShopList .shopitem','#savePurchase','#purchaseHistory']){
    await page.locator(selector).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    const g=await geometry();
    assert.ok(g.documentWidth<=width+1&&g.bodyWidth<=width+1,`horizontal overflow at ${width}: ${JSON.stringify(g)}`);
    assert.ok(g.nav.left>=-1&&g.nav.right<=width+1&&g.nav.bottom<=height+1&&g.nav.top>=0,`nav fits at ${width}`);
    assert.ok(g.status.left>=-1&&g.status.right<=width+1&&g.status.bottom<=g.nav.top+1&&g.status.top>=0,`status fits above nav at ${width}`);
    for(const c of g.controls)assert.ok(c.left>=-1&&c.right<=width+1,`control overflows at ${width}: ${JSON.stringify(c)}`);
   }
   const first=page.locator('#fullShopList .shopitem').first();
   assert.ok((await first.locator('.shopname').boundingBox()).height<=44,'compact name');
   assert.ok((await first.locator('.cost').boundingBox()).height<=44,'compact price');
   const plus=first.locator('[data-action="plus"]'),count=first.locator('.count');
   const before=Number(await count.textContent());
   await plus.tap();assert.equal(Number(await count.textContent()),before+1);
   await first.locator('[data-action="unitPrice"]').fill('2.50');
   await first.locator('[data-action="done"]').check();
   assert.ok(await first.locator('[data-action="done"]').isChecked());
   await page.locator('[data-page="sales"]').tap();
   assert.ok(await page.locator('#reservationsCard').isVisible());
   assert.deepEqual(errors,[]);
   await ctx.close();
  }
 }finally{await browser.close()}
});
