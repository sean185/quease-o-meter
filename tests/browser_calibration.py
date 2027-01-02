"""Exercise stationary calibration without using physical sensors."""
from browser_upgrade import current_version, Shell, ThreadingHTTPServer, Thread, partial, sync_playwright


def check(page, url):
    page.set_default_timeout(60000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.add_init_script("""
      class FakeSensor extends EventTarget {
        x = 0.06; y = 0; z = 0;
        start() { this.timer = setInterval(() => this.dispatchEvent(new Event('reading')), 20); }
        stop() { clearInterval(this.timer); }
      }
      Object.defineProperty(window,'LinearAccelerationSensor',{value:FakeSensor});
      Object.defineProperty(window,'GravitySensor',{value:class extends FakeSensor {x=0; z=9.81;}});
    """)
    page.goto(url)
    page.wait_for_function("v => document.querySelector('#connPill').textContent.includes(v)", arg=current_version)
    page.evaluate("""async () => {
      const db = await import('./storage.js');
      await db.saveGarageState({active_car_id:'one',cars:['one','two'].map(car_id =>
        ({car_id,vehicle_name:car_id,mount_placement:'console_rigid'}))});
      await db.savePref('sensors',{imu:true,gps:false,mic:false,wake:false});
    }""")
    page.reload()
    page.click('#garageRecord')
    page.click('#btnOpenCalibrate')
    page.click('#btnRunCalibrate')
    page.wait_for_function("document.querySelector('#calStatusMsg').textContent.includes('applied')")
    page.goto(url + '#setup')
    page.reload()
    page.wait_for_function("document.querySelector('#calBadgeHome').textContent.includes('0.06')")
    page.evaluate("document.querySelector('#selPlacement').value='dash_vent';document.querySelector('#selPlacement').dispatchEvent(new Event('change'))")
    assert page.text_content('#calBadgeHome') == 'Calibrate phone'
    page.wait_for_function("""async () => (await (await import('./storage.js')).getGarageState()).mount_placement==='dash_vent'""")
    page.evaluate("""async () => {
      const db=await import('./storage.js');
      const garage=await db.getGarageState();
      garage.active_car_id='two';
      await db.saveGarageState(garage);
    }""")
    page.reload()
    page.wait_for_function("document.querySelector('#recordVehicleName').textContent.toLowerCase().includes('two')")
    assert page.text_content('#calBadgeHome') == 'Calibrate phone'
    assert not errors, errors
    print('PASS calibration, reload, mount and vehicle isolation')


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
