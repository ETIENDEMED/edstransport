const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFile}=require('node:fs/promises');
const {createServer}=require('node:http');
const path=require('node:path');
const {chromium}=require('playwright');

test('moving pages and quote wizard work at phone, tablet and desktop widths',{timeout:45000},async t=>{
  const root=path.resolve(__dirname,'../../website');
  const types={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.webp':'image/webp'};
  const server=createServer(async (req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.join(root,pathname,pathname.endsWith('/')?'index.html':'');
    try{const body=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'}).end(body);}
    catch{res.writeHead(404).end();}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE_PATH,args:['--no-sandbox']});
  t.after(()=>browser.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const page=await browser.newPage();
  page.setDefaultTimeout(4000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('https://fonts.*/**',route=>route.abort());
  for(const width of [360,768,1440]){
    await page.setViewportSize({width,height:900});
    await page.goto(origin+'/moving/');
    await page.getByRole('heading',{name:'ED’S Moving & Logistics'}).waitFor();
    await page.getByRole('link',{name:'Book your move',exact:true}).waitFor();
    await page.locator('.moving-hero-photo').evaluate(img=>img.decode());
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await page.locator('.moving-service').count(),15);
  }
  for(const key of ['residential','commercial','long-distance','furniture-delivery','packing','labour','packages','areas','quote','book','track','checklist','faq','contact','careers']){
    assert.equal((await page.goto(origin+'/moving/'+key+'/')).status(),200);
    await page.locator('main h1').waitFor();
  }
  await page.setViewportSize({width:360,height:800});
  await page.goto(origin+'/moving/quote/?service=residential');
  const next=page.getByRole('button',{name:'Continue',exact:true});
  const heading=name=>page.getByRole('heading',{name,exact:true});
  await next.click();
  await heading('Addresses and stops').waitFor();
  await page.getByLabel('Pickup street address and community').fill('123');
  await page.getByLabel('Destination street address and community').fill('2 Test Street, Penhold');
  await next.click();
  assert.match(await page.getByLabel('Pickup street address and community').evaluate(input=>input.validationMessage),/address/);
  await page.getByLabel('Pickup street address and community').fill('1 Test Street, Red Deer');
  await page.getByRole('button',{name:'Add a stop'}).click();
  await page.getByLabel('Stop 1 address').fill('3 Sample Road, Springbrook');
  await page.getByRole('button',{name:'Save draft'}).click();
  await page.getByText('Draft saved in this tab.',{exact:false}).waitFor();
  await page.goto(origin+'/moving/quote/');
  await page.getByRole('button',{name:'Resume draft'}).click();
  await heading('Addresses and stops').waitFor();
  assert.equal(await page.getByLabel('Stop 1 address').inputValue(),'3 Sample Road, Springbrook');
  await next.click();
  await page.getByLabel('Preferred moving date').fill('2085-07-20');
  await page.getByLabel('Preferred time in Alberta').selectOption('Afternoon');
  await next.click();
  await heading('Property type and size').waitFor();
  await page.locator('select[name=propertyType]').selectOption('House');
  await page.locator('select[name=propertySize]').selectOption('Two-bedroom property');
  await next.click();
  await page.getByLabel('Floors to climb').fill('2');
  await next.click();
  await page.getByLabel('Packing',{exact:true}).check();
  await next.click();
  await page.getByLabel('Your name').fill('Sample customer');
  await page.getByLabel('Phone or email').fill('sample@example.test');
  await page.getByLabel('What are you moving?').fill('A sofa and boxes.');
  await next.click();
  await heading('Review and submit').waitFor();
  await page.getByText('A sofa and boxes.',{exact:true}).waitFor();
  const email=new URL(await page.getByRole('link',{name:'Email request',exact:true}).getAttribute('href'));
  assert.equal(email.pathname,'edwinanu@yahoo.ca');
  assert.equal(email.searchParams.get('subject'),'ED’S moving quote request for 2085-07-20');
  assert.match(email.searchParams.get('body'),/Sample customer/);
  assert.deepEqual(errors,[]);
});
