"""From repo root: python tests/browser_upgrade.py (Playwright and Chrome)."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
import re
import subprocess
from threading import Thread
from zipfile import ZipFile

from playwright.sync_api import sync_playwright

# Serve only the versioned PWA. Never touch the user's profile or preview origin.
with ZipFile(BytesIO(subprocess.check_output(
        ['git', 'archive', '--format=zip', 'c0c108f', 'pwa']))) as archive:
    baseline = {name[4:]: archive.read(name) for name in archive.namelist()}


class Shell(SimpleHTTPRequestHandler):
    old = True
    rollback = False

    def send_head(self):
        path = self.path.split('?')[0].lstrip('/') or 'index.html'
        if not self.old:
            return super().send_head()
        if path not in baseline:
            self.send_error(404)
            return None
        body = baseline[path]
        if self.rollback and path in ('app.js', 'sw.js'):
            body = body.replace(b"'v99'", b"'v99-rollback'").replace(b'worker.js?v99', b'worker.js?v99-rollback')
        self.send_response(200)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        return BytesIO(body)

    def log_message(self, *_):
        pass


seed = """async () => {
  const db = await import('./storage.js');
  await db.savePref('sensors', {imu:true,gps:false,mic:false,wake:false});
  await db.savePref('driverStyleEnabled', false);
  await db.savePref('mapProvider', 'offline');
  await db.savePref('experience', 'malformed');
  localStorage.setItem('quease.experimental','on');
  await db.saveGarageState({vehicle_name:'Family car'});
  const base = {mode:'car', started_at_iso:'2020-01-01T00:00:00Z', duration_s:1, summary:{}};
  await db.saveJourney({...base, journey_id:'partial'}, [{t:0}]);
  await db.saveRawChunk('partial','accel',0,[{t:0,x:1,y:2,z:3}]);
  await db.saveJourney({...base, journey_id:'legacy', raw_imu_archived:true,
    archived_fingerprint:{metric_version:1}});
}"""

snapshot = """async () => {
  const db = await import('./storage.js');
  const garage = await db.getGarageState();
  // Compare the v99 schema, ignoring newly introduced empty optional strings.
  for (const c of garage.cars) {
    if (c.brand === '') delete c.brand;
    if (c.model === '') delete c.model;
  }
  return [await db.getPref('driverStyleEnabled'), await db.getPref('sensors'),
    localStorage.getItem('quease.experimental'), garage,
    await db.getJourney('legacy'), await db.getJourney('partial'),
    await db.getRawStreamRows('partial','accel'),
    (await db.listJourneys()).map(j=>j.journey_id).sort()];
}"""


def install_case(browser, url, case):
    Shell.old = case != 'clean'
    page = browser.new_page()
    page.set_default_timeout(10000)
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    page.goto(url)
    page.evaluate("""async () => {
        const db = await import('./storage.js');
        for (let i = 0; i < 100; i++) {
            if (await db.getPref('sample_seeded_v1')) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error('Sample setup timed out');
    }""")
    page.evaluate("async () => { await navigator.serviceWorker.ready }")
    if case == 'settings':
        page.evaluate("""async () => {
          const db = await import('./storage.js');
          for (const j of await db.listJourneys()) await db.deleteJourney(j.journey_id);
          await db.savePref('driverStyleEnabled', false);
          await db.savePref('theme','light');
        }""")
    if Shell.old:
        Shell.old = False
        page.evaluate("async () => { await (await navigator.serviceWorker.ready).update() }")
        page.wait_for_selector('#btnVersion.update-ready', state='attached')
        page.click('#btnVersion')
        page.click('#btnCheckUpdate')
        page.wait_for_function("v => document.querySelector('#connPill').textContent.includes(v)", arg=current_version)
    for _ in range(2):
        page.reload()
        page.wait_for_function("v => document.querySelector('#connPill').textContent.includes(v)", arg=current_version)
        prefs = page.evaluate("async () => (await import('./storage.js')).getPref('experience')")
        assert prefs['detail'] == ('casual' if case == 'clean' else 'advanced')
        assert prefs['motionFocus'] == (case != 'clean')
        data = page.evaluate(snapshot)
        assert len(data[-1]) == (0 if case == 'settings' else 1)
        if case == 'settings':
            assert data[0] is False
            assert page.evaluate("async () => (await import('./storage.js')).getPref('theme')") == 'light'
    print('PASS', case)
    page.context.close()


def check(browser, url):
    for case in ['clean', 'sample', 'settings']:
        install_case(browser, url, case)
    Shell.old = True
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    page.set_default_timeout(12000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    page.goto(url)
    page.wait_for_function("document.querySelector('#connPill').textContent.includes('v99')")
    page.evaluate("""async () => {
        const db = await import('./storage.js');
        for (let i = 0; i < 100; i++) {
            if (await db.getPref('sample_seeded_v1')) return;
            await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw Error('Sample setup timed out');
    }""")
    assert page.evaluate("async()=> (await (await import('./storage.js')).listJourneys()).length") == 1
    page.evaluate(seed)
    page.reload()
    page.click('#btnStartSim')
    page.wait_for_selector('#btnStop')
    Shell.old = False
    page.evaluate('async () => { await (await navigator.serviceWorker.ready).update() }')
    page.wait_for_selector('#btnVersion.update-ready', state='attached')
    assert page.is_disabled('#btnCheckUpdate') and page.is_visible('#btnStop')
    page.click('#btnStop')
    page.click('#btnStop')
    page.wait_for_selector('#skipRecall')
    page.click('#skipRecall')
    before = page.evaluate(snapshot)
    assert len(before[-1]) == 4
    page.click('#btnVersion')
    page.click('#btnCheckUpdate')
    version = re.search(r"APP_VERSION = '([^']+)'", Path('pwa/sw.js').read_text()).group(1)
    page.wait_for_function("v => document.querySelector('#connPill').textContent.includes(v)", arg=version)
    page.context.set_offline(True)
    for _ in range(2):
        page.reload()
        page.wait_for_function("document.querySelector('#connPill').textContent.includes('Offline')")
        assert page.evaluate(snapshot) == before
        page.evaluate("""async () => {for (const name of ['trip-evidence','share-fields','vehicle-match','avatar','discovery'])
            await import('./'+name+'.js')}""")
    assert not errors, errors
    print('PASS', browser.version, 'v99 to', version, 'recording, stored data and two offline reloads')
    page.context.set_offline(False)
    Shell.old = Shell.rollback = True
    page.evaluate("async () => { await (await navigator.serviceWorker.ready).update() }")
    page.wait_for_selector('#btnVersion.update-ready', state='attached')
    page.click('#btnVersion')
    page.click('#btnCheckUpdate')
    page.wait_for_function("document.querySelector('#connPill').textContent.includes('v99-rollback')")
    assert page.evaluate(snapshot) == before
    assert not errors, errors
    print('PASS v99 rollback with fresh cache')
    page.context.close()


current_version = re.search(r"APP_VERSION = '([^']+)'", Path('pwa/sw.js').read_text()).group(1)

if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Shell, directory='pwa')) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                check(pw.chromium.launch(channel='chrome'), f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
