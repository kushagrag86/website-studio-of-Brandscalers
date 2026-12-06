const http = require('http');

async function get(path) {
  return new Promise((resolve, reject) => {
    http.get(`http://localhost:3000${path}`, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, headers: res.headers, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, headers: res.headers, body: data });
        }
      });
    }).on('error', reject);
  });
}

async function post(path, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request(
      `http://localhost:3000${path}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload),
        },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => (data += chunk));
        res.on('end', () => {
          try {
            resolve({ status: res.statusCode, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode, body: data });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function runSmokeTests() {
  console.log('=== STARTING PHASE 2 HTTP SMOKE TESTS ===\n');

  // Test 1: GET /
  console.log('Test 1: GET / (Application Entry & Auth Gate)');
  const resHome = await get('/');
  console.log(`Status: ${resHome.status}`);
  if (resHome.status !== 200) throw new Error(`GET / returned status ${resHome.status}`);
  if (typeof resHome.body !== 'string' || !resHome.body.includes('Website Studio 2.0')) {
    throw new Error('Page does not contain expected Website Studio 2.0 branding');
  }
  console.log('✓ GET / returned 200 with Website Studio 2.0 shell.\n');

  const sampleBrief = {
    businessName: 'Highland Dental Care',
    businessType: 'Family Dental Practice',
    primaryGoal: 'enquiries',
    targetAudience: 'Inverness families',
    location: 'Inverness, Scotland',
    servicesOrProducts: [
      { id: '1', name: 'General Checkups', source: 'user' },
    ],
    preferredDesignDirection: 'local-service',
  };

  // Test 2: Unauthenticated POST /api/plan must return 401
  console.log('Test 2: Unauthenticated POST /api/plan -> 401');
  const resPlan = await post('/api/plan', { profile: sampleBrief });
  console.log(`Status: ${resPlan.status}`);
  if (resPlan.status !== 401) throw new Error(`Expected 401 on unauthenticated /api/plan, got ${resPlan.status}`);
  console.log('✓ Unauthenticated POST /api/plan rejected with HTTP 401.\n');

  // Test 3: Unauthenticated POST /api/generate must return 401
  console.log('Test 3: Unauthenticated POST /api/generate -> 401');
  const resGen = await post('/api/generate', { profile: sampleBrief });
  console.log(`Status: ${resGen.status}`);
  if (resGen.status !== 401) throw new Error(`Expected 401 on unauthenticated /api/generate, got ${resGen.status}`);
  console.log('✓ Unauthenticated POST /api/generate rejected with HTTP 401.\n');

  // Test 4: Unauthenticated GET /api/projects must return 401
  console.log('Test 4: Unauthenticated GET /api/projects -> 401');
  const resProjects = await get('/api/projects');
  console.log(`Status: ${resProjects.status}`);
  if (resProjects.status !== 401) throw new Error(`Expected 401 on unauthenticated /api/projects, got ${resProjects.status}`);
  console.log('✓ Unauthenticated GET /api/projects rejected with HTTP 401.\n');

  // Test 5: Unauthenticated GET /api/credits must return 401
  console.log('Test 5: Unauthenticated GET /api/credits -> 401');
  const resCredits = await get('/api/credits');
  console.log(`Status: ${resCredits.status}`);
  if (resCredits.status !== 401) throw new Error(`Expected 401 on unauthenticated /api/credits, got ${resCredits.status}`);
  console.log('✓ Unauthenticated GET /api/credits rejected with HTTP 401.\n');

  console.log('=== ALL PHASE 2 HTTP SMOKE TESTS PASSED! ===');
}

runSmokeTests().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
