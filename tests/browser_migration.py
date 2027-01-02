"""Exercise v100 IndexedDB migration in an isolated Chrome profile."""
from browser_upgrade import (Shell, ThreadingHTTPServer, Thread, partial, sync_playwright,
                             baseline, ZipFile, BytesIO, subprocess)


def check(page, url):
    page.set_default_timeout(60000)
    page.goto(url)
    page.evaluate("async () => { await navigator.serviceWorker.ready }")
    page.evaluate("""async () => {
      const db = await import('./storage.js');
      await db.savePref('meterConfig', {jerk_lpf_hz:5, noise_deadband_ms2:0.3});
      const raw = Array.from({length:181}, (_,i) => ({t:i/60,x:0,y:0,z:0}));
      for (const id of ['ready','archived','partial','interrupted']) {
        const ride = {journey_id:id, mode:'car', duration_s:3, summary:{max_score:80},
          started_at_iso:'2026-01-01T00:00:00Z', raw_imu_archived:id==='archived',
          interrupted:id==='interrupted', stream_stats:{accel:{rows:181}},
          meter_config:{jerk_lpf_hz:5, noise_deadband_ms2:0.04},
          annotations:[{t:1,text:'Test'}]};
        await db.saveJourney(ride, [1,2,3].map(t=>({t,nausea_proxy:80,speed_kmh:12})));
        if (!ride.raw_imu_archived)
          await db.saveRawChunk(id,'accel',0,id==='partial'?raw.slice(0,30):raw);
      }
    }""")
    Shell.old = False
    page.evaluate("async () => { await (await navigator.serviceWorker.ready).update() }")
    page.wait_for_selector('#btnVersion.update-ready', state='attached')
    page.click('#btnVersion')
    page.click('#btnCheckUpdate')
    page.wait_for_function("document.getElementById('timelineUpdateNotice')?.textContent")
    read = """async () => {
      const db = await import('./storage.js');
      return Promise.all(['ready','archived','partial','interrupted'].map(id=>db.getJourney(id)));
    }"""
    saved = page.evaluate(read)
    record = saved[0]['journey']
    assert record['summary']['max_score'] == 0
    assert record['meter_config']['noise_deadband_ms2'] == 0.04
    assert record['meter_config']['jerk_lpf_hz'] == 3
    assert record['annotations'][0]['text'] == 'Test'
    assert saved[0]['timeline'][1]['speed_kmh'] == 12
    assert all(item['journey']['summary'] == {'max_score': 80} for item in saved[1:])
    page.context.set_offline(True)
    page.reload()
    page.wait_for_function("document.querySelector('#connPill').textContent.includes('Offline')")
    assert page.evaluate(read) == saved
    assert not page.locator('#timelineUpdateNotice').text_content()
    print('PASS v100 migration and offline reload')


if __name__ == '__main__':
    with ZipFile(BytesIO(subprocess.check_output(
            ['git', 'archive', '--format=zip', '5535475', 'pwa']))) as archive:
        baseline.clear()
        baseline.update({name[4:]: archive.read(name) for name in archive.namelist()})
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Shell, directory='pwa')) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                check(pw.chromium.launch(channel='chrome').new_page(),
                      f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
