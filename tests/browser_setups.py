"""Local pressure comparisons with synthetic archived fingerprints."""
from browser_upgrade import Shell, ThreadingHTTPServer, Thread, partial, sync_playwright


def check(page, url):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(60000)
    page.goto(url)
    page.wait_for_selector('#firstSetup')
    page.evaluate("""async () => {
      const db = await import('./storage.js');
      await db.savePref('mapProvider','offline');
      await db.saveGarageState({active_car_id:'a',cars:[{car_id:'a',vehicle_name:'Fixture',
        mount_placement:'console_rigid',tyre_pressure_kpa:250}]});
      for (const [i,kpa] of [250,250,270,270,290].entries()) {
        const fp = {available:true,metric_version:2,target_fs_hz:40,mount_placement:'console_rigid',
          psd:{urban:{windows:10,steady_gated:true,rms_1_2:.14,rms_wf:kpa===250?.05:.03,rms_2_20:.28}},
          body_compliance:{corner_roll_dps_per_ms2:1.5,manoeuvres:2}};
        await db.saveJourney({journey_id:'setup'+i,mode:'car',car_id:'a',vehicle_name:'Fixture',
          started_at_iso:'2026-01-0'+(i+1)+'T00:00:00Z',duration_s:60,source:'pwa_live',
          mount_placement:'console_rigid',mount_confirmed:kpa!==290,tyre_pressure_kpa:kpa,
          summary:{timeline_metric_version:2},raw_imu_archived:true,archived_garage:fp,
          archived_fingerprint:fp},[]);
      }
    }""")
    page.reload()
    page.click('#compareFromCar')
    page.select_option('#pressureB','270')
    page.click('#runPressure')
    page.wait_for_selector('#pressureResults table')
    assert page.locator('#pressureResults tbody tr').count() == 4
    assert '+' in page.inner_text('#pressureResults tbody tr:first-child')
    assert 'Repeated' in page.inner_text('#pressureResults')
    assert page.is_visible('#pressureExcluded')
    page.click('#pressureResults details:first-of-type summary')
    assert page.locator('#pressureResults details[open] button').count() == 2
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
    page.select_option('#pressureBand','highway')
    page.click('#runPressure')
    page.wait_for_selector('#pressureHint:text("No comparable pair")')
    page.select_option('#pressureB','250')
    assert page.is_disabled('#runPressure')
    page.click('[data-nav=setup]')
    assert page.input_value('#quickPressure') == '250'
    page.fill('#quickPressure','270')
    page.click('#btnStartSim')
    page.click('#btnStop')
    page.click('#btnStop')
    page.wait_for_selector('#skipRecall')
    assert page.evaluate("""async () => {
      const db=await import('./storage.js');
      const ride=(await db.listJourneys()).find(j=>j.source==='pwa_simulator');
      return ride.tyre_pressure_kpa===270 && (await db.getGarageState()).tyre_pressure_kpa===250;
    }""")
    assert not errors, errors
    print('PASS pressure groups, missing evidence, narrow screen and journey-only pressure')


if __name__ == '__main__':
    Shell.old = False
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Shell, directory='pwa')) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                check(pw.chromium.launch(channel='chrome').new_page(viewport={'width':320,'height':740}),
                      f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
