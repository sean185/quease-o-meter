"""Post-ride placement corrections in an isolated Chrome profile."""
from browser_upgrade import Shell, ThreadingHTTPServer, Thread, partial, sync_playwright


def check(page, url):
    errors = []
    page.on('pageerror', lambda error: (errors.append(str(error)), print('Browser error',error)))
    page.set_default_timeout(60000)
    page.goto(url)
    page.wait_for_selector('#firstSetup')
    page.evaluate("""async () => {
      const db = await import('./storage.js');
      await db.savePref('mapProvider','offline');
      await db.saveGarageState({active_car_id:'a',cars:[{car_id:'a',vehicle_name:'Fixture',
        mount_placement:'console_rigid',tyre_pressure_kpa:250}]});
      const ride = {journey_id:'edit',mode:'car',car_id:'a',vehicle_name:'Fixture',
        started_at_iso:'2026-01-01T00:00:00Z',duration_s:60,source:'pwa_live',
        mount_placement:'console_rigid',mount_confirmed:false,tyre_pressure_kpa:270,
        summary:{timeline_metric_version:2},meter_config:{noise_deadband_ms2:0.03}};
      await db.saveJourney(ride,Array.from({length:60},(_,i)=>({t:i+1,nausea_proxy:12})));
      await db.saveRawChunk('edit','accel',0,Array.from({length:3600},(_,i)=>({
        t:i/60,x:0,y:0,z:0.1*Math.sin(i/6)})));
    }""")
    page.goto(url + '#journeys')
    page.reload()
    page.locator('.saved-item-content').filter(has_text='Fixture').first.click()
    page.click('#rideMountSummary')
    assert '270 kPa' in page.inner_text('#rideMountSummary')
    assert not page.is_checked('#rideRigid')
    page.check('#rideRigid')
    page.select_option('#ridePlacement', 'dash_vent')
    assert not page.is_checked('#rideRigid')
    page.check('#rideRigid')
    page.click('#saveRideMount')
    page.wait_for_selector('#rideMountStatus:text("confirmed")')
    page.reload()
    page.wait_for_selector('#rideMountSummary:text("Confirmed after ride")')
    assert page.evaluate("""async () => {
      const db=await import('./storage.js');
      const {journey:j,timeline}=await db.getJourney('edit');
      const garage=await db.getGarageState();
      return j.mount_confirmed && j.mount_confirmation_source==='post_trip' &&
        j.mount_placement==='dash_vent' && j.tyre_pressure_kpa===270 &&
        j.meter_config.noise_deadband_ms2===0.03 && timeline.length===60 &&
        garage.mount_placement==='console_rigid' && garage.tyre_pressure_kpa===250;
    }""")
    page.click('#rideMountSummary')
    page.select_option('#ridePlacement','handheld')
    assert not page.is_visible('#rideRigid')
    page.click('#saveRideMount')
    page.wait_for_selector('#rideMountStatus:text("excluded")')
    assert not page.evaluate("""async () =>
      (await (await import('./storage.js')).getJourney('edit')).journey.mount_confirmed""")
    assert not errors, errors
    print('PASS mount correction, reload, pressure history and confirmation removal')


if __name__ == '__main__':
    Shell.old = False
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Shell, directory='pwa')) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                check(pw.chromium.launch(channel='chrome').new_page(),
                      f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
