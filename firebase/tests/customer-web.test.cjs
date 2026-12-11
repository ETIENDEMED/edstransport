const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFile} = require('node:fs/promises');
const {createServer} = require('node:http');
const path = require('node:path');
const {test} = require('node:test');
const {chromium} = require('playwright');

const root = path.resolve(__dirname, '../..');
const cdn = 'https://www.gstatic.com/firebasejs/11.10.0/';
const projectId = process.env.GCLOUD_PROJECT || 'demo-eds';
const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const dbHost = process.env.FIRESTORE_EMULATOR_HOST;

test('signup, email verification, profile and private ride history', {timeout: 90000}, async t => {
  assert.match(projectId, /^demo-/);
  for (const host of [authHost, dbHost]) assert.match(host || '', /^(localhost|127\.0\.0\.1):\d+$/);
  const config = {
    apiKey: 'demo-key', authDomain: projectId + '.firebaseapp.com', projectId, appId: '1:123:web:abc123'
  };
  execFileSync(process.execPath, ['scripts/build-website.mjs'], {
    cwd: root, env: {...process.env, EDS_CUSTOMER_ONLY:'true', PUBLIC_FIREBASE_WEB_CONFIG: JSON.stringify(config)}
  });

  const headersFile = await readFile(path.join(root, 'dist/_headers'), 'utf8');
  const csp = headersFile.match(/Content-Security-Policy: (.*)/)[1];
  const mime = {'.html':'text/html; charset=utf-8', '.js':'text/javascript', '.css':'text/css', '.webp':'image/webp'};
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    const filename = path.join(root, 'dist', pathname, pathname.endsWith('/') ? 'index.html' : '');
    try {
      const body = await readFile(filename);
      res.setHeader('Content-Type', mime[path.extname(filename)] || 'application/octet-stream');
      res.setHeader('Content-Security-Policy', csp.replace('connect-src ', `connect-src http://${authHost} http://${dbHost} `));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  t.after(() => server.close());
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;

  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, args:['--no-sandbox']});
  t.after(() => browser.close());
  const context = await browser.newContext();
  if (process.env.PLAYWRIGHT_ASSETS_USE_NODE_TRUST === 'true') {
    await context.route(/^https:\/\/(www\.gstatic\.com\/firebasejs\/11\.10\.0\/|fonts\.googleapis\.com\/|fonts\.gstatic\.com\/)/, async route => {
      const response = await fetch(route.request().url());
      await route.fulfill({
        status: response.status,
        contentType: response.headers.get('content-type'),
        headers: {'access-control-allow-origin':'*'},
        body: Buffer.from(await response.arrayBuffer())
      });
    });
  }
  await context.route(cdn + 'firebase-firestore.js', route => {
    const sdk = cdn + 'firebase-firestore.js?eds-test-sdk';
    return route.fulfill({
      contentType:'text/javascript',
      headers:{'access-control-allow-origin':'*'},
      body:`export * from '${sdk}';
        import {setDoc as write} from '${sdk}';
        export function setDoc(ref, data, ...options) {
          if (ref.path.startsWith('trips/') && sessionStorage.getItem('fail-ride-once')) {
            sessionStorage.removeItem('fail-ride-once');
            throw new Error('Simulated write failure');
          }
          return write(ref, data, ...options);
        }`
    });
  });
  // The callable's pricing, coverage checks, and money totals are exercised in test:alberta.
  await context.route(`https://northamerica-northeast1-${projectId}.cloudfunctions.net/estimateEdRide`,route=>{
    const headers={'access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization'};
    if(route.request().method()==='OPTIONS') return route.fulfill({status:204,headers});
    return route.fulfill({contentType:'application/json',headers,body:JSON.stringify({data:{mode:'fixed',totalCents:735}})});
  });
  // Adapt only the Firebase connection endpoints for the local test. The application and SDK otherwise run unchanged.
  await context.route(origin + '/config.js', async route => {
    const response = await route.fetch();
    const module = await response.text();
    const [hostname, port] = dbHost.split(':');
    await route.fulfill({response, body: module + `
      import {initializeApp} from '${cdn}firebase-app.js';
      import {getAuth,connectAuthEmulator} from '${cdn}firebase-auth.js';
      import {getFirestore,connectFirestoreEmulator} from '${cdn}firebase-firestore.js';
      const app = initializeApp(firebaseConfig);
      connectAuthEmulator(getAuth(app), ${JSON.stringify('http://' + authHost)}, {disableWarnings:true});
      connectFirestoreEmulator(getFirestore(app), ${JSON.stringify(hostname)}, ${Number(port)});
    `});
  });

  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('requestfailed', request => errors.push(request.failure()?.errorText + ' ' + new URL(request.url()).hostname));
  page.setDefaultTimeout(12000);
  const email = 'rider-' + Date.now() + '@example.test';
  const password = 'Demo-rider-53174';
  const heading = name => page.getByRole('heading', {name, exact:true});
  const button = name => page.getByRole('button', {name, exact:true});
  const pickup = page.getByLabel('Pickup address', {exact:true});
  const destination = page.getByLabel('Destination address', {exact:true});
  const pickupPostal = page.getByLabel('Pickup postal code');
  const destinationPostal = page.getByLabel('Destination postal code');
  const review = button('Review ride request');
  async function verifyPostalLayout(stacked) {
    const from = await pickupPostal.boundingBox();
    const to = await destinationPostal.boundingBox();
    assert.ok(stacked ? to.y > from.y : to.x > from.x && from.y === to.y);
  }
  async function credentials(address) {
    await page.getByLabel('Email', {exact:true}).fill(address).catch(error => {
      throw new Error('Sign-in form did not load. ' + errors.join(' | '), {cause:error});
    });
    await page.getByLabel('Password', {exact:true}).fill(password);
  }
  async function verify(address) {
    await heading('Verify your email').waitFor();
    await button('Resend verification email').click();
    await page.getByText('Verification email sent.').waitFor();
    const codes = await fetch(`http://${authHost}/emulator/v1/projects/${projectId}/oobCodes`).then(res => res.json());
    const code = codes.oobCodes.find(entry => entry.email === address && entry.requestType === 'VERIFY_EMAIL');
    assert.ok(code, 'Firebase emitted an email verification link');
    const link = new URL(code.oobLink);
    assert.equal(link.host, authHost);
    assert.equal((await fetch(link)).ok, true, 'Firebase accepted the verification link');
    await button('I’ve verified my email').click();
    await heading('My Account').waitFor();
  }

  assert.equal((await page.goto(origin + '/')).status(), 200);
  await heading('Plan your ride').waitFor();
  await verifyPostalLayout(false);
  assert.equal((await fetch(origin+'/airport/')).status, 200);
  assert.equal((await fetch(origin+'/admin/')).status, 404);
  await review.click();
  await page.getByText('Enter your pickup address.', {exact:true}).waitFor();
  await pickup.fill('Test pickup in Springbrook');
  await destination.fill('Test destination in Penhold');
  await pickupPostal.fill('Invalid');
  await review.click();
  await page.getByText(/Enter a valid Alberta postal code/).waitFor();
  await pickupPostal.fill('T4S 1V6');
  await destinationPostal.fill('T0M 1R0');
  await review.click();
  await page.getByText(/Estimated fare.*7\.35.*including GST/).waitFor();
  await button('Send ride request').click();
  await page.getByRole('link',{name:'Sign in to continue'}).click();
  await page.getByRole('main').getByRole('link',{name:'Sign Up',exact:true}).click();
  assert.equal(new URL(page.url()).searchParams.get('next'),'/?resume=ride#ride-planner');
  await credentials(email);
  await button('Sign Up').click();
  await heading('Verify your email').waitFor();
  assert.equal(await page.getByText('My profile', {exact:true}).count(), 0);
  await verify(email);

  await page.getByRole('textbox', {name:'Name', exact:true}).fill('Test Rider One');
  await page.getByRole('textbox', {name:'Address', exact:true}).fill('Test profile address');
  await button('Save profile').click();
  await page.getByText('Profile saved.').waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('input[name="name"]')?.value === 'Test Rider One');

  await page.getByRole('link',{name:'Return to request review'}).click();
  await page.getByText(/Test pickup in Springbrook/).waitFor();
  await page.evaluate(()=>sessionStorage.setItem('fail-ride-once','true'));
  await button('Send ride request').click();
  await page.getByText(/Your request couldn’t be sent/).waitFor();
  await page.getByText(/Test pickup in Springbrook/).waitFor();
  await button('Send ride request').click();
  await heading('Request received').waitFor();
  await page.getByText(/Your reference is/).waitFor();
  await page.setViewportSize({width:375,height:812});
  await page.goto(origin + '/?ride=scheduled');
  await verifyPostalLayout(true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
  await pickup.fill('Scheduled test pickup');
  await destination.fill('Scheduled test destination');
  await review.click();
  await page.getByText('Choose a pickup date.',{exact:true}).waitFor();
  const future = new Date();
  future.setUTCDate(future.getUTCDate()+3);
  await page.getByLabel('Pickup date').fill(future.toISOString().slice(0,10));
  await page.getByLabel('Pickup time').fill('14:30');
  await review.click();
  await page.getByText(/Alberta time/).waitFor();
  await button('Send ride request').click();
  await heading('Request received').waitFor();
  await page.goto(origin + '/account/');
  await button('Ride history').click();
  await page.getByText('Test pickup in Springbrook to Test destination in Penhold').waitFor();
  await page.getByText('Scheduled test pickup to Scheduled test destination').waitFor();
  await page.getByRole('link', {name:'View payment'}).first().waitFor();
  await button('Orders').click();
  await page.getByText('No orders yet.').waitFor();
  await button('Sign Out').click();
  await heading('Sign In').waitFor();
  assert.equal(await page.getByText('Test Rider One').count(), 0);
  await credentials(email);
  await button('Sign In').click();
  await heading('My Account').waitFor();
  await page.waitForFunction(() => document.querySelector('input[name="name"]')?.value === 'Test Rider One');
  await button('Sign Out').click();
  await heading('Sign In').waitFor();

  await page.goto(origin + '/account/?mode=signup');
  const otherEmail = 'other-' + Date.now() + '@example.test';
  await credentials(otherEmail);
  await button('Sign Up').click();
  await verify(otherEmail);
  const otherName = page.getByRole('textbox', {name:'Name', exact:true});
  assert.equal(await otherName.inputValue(), '');
  await button('Ride history').click();
  await page.getByText('No rides or deliveries yet.').waitFor();
});
