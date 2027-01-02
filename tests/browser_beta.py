"""Local v100 integration exercises using isolated, synthetic IndexedDB data."""
from browser_upgrade import Shell, ThreadingHTTPServer, Thread, partial, sync_playwright

fixture = """async () => {
  const db = await import('./storage.js');
  await db.savePref('mapProvider','offline');
  await db.saveGarageState({active_car_id:'one',cars:[
    {car_id:'one',vehicle_name:'First'},
    {car_id:'two',vehicle_name:'Second CANARY',brand:'Example',model:'Estate'}
  ]});
  const fp = {available:true,metric_version:2,target_fs_hz:40,mount_placement:'console_rigid',
    psd:{urban:{windows:12,steady_gated:true,rms_1_2:.14,rms_wf:.05,rms_2_20:.28,upper_hz:19.2}},
    body_compliance:{corner_roll_dps_per_ms2:1.72,manoeuvres:3,corner_n:40},quality:{}};
  await db.saveJourney({journey_id:'fixture',source:'test',started_at_iso:'2020-01-01T00:00:00Z',
    mode:'car',car_id:'two',vehicle_name:'Second CANARY',duration_s:180,summary:{},mount_confirmed:true,
    mount_placement:'console_rigid',raw_imu_archived:true,archived_garage:fp,
    passenger_rating:'queasy',passenger_recall:{from:150,to:150,timing:'around'},
    archived_events:[{type:'bump',label:'Vertical bump',t:65,value:2,unit:'m/s²',mmss:'01:05'}]},
    Array.from({length:181},(_,t)=>({t,nausea_proxy:20})));
}"""


def check(browser, url):
    page = browser.new_page(viewport={'width': 390, 'height': 844})
    errors = []
    page.on('pageerror', lambda e: (errors.append(str(e)), print(str(e))))
    page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(url) else r.abort())
    page.set_default_timeout(5000)
    page.goto(url)
    click = page.click
    page.wait_for_selector('#firstSetup')
    assert page.locator('[data-nav]').all_text_contents()[0].strip() == 'Vehicles'
    click('#garageLearn summary')
    click('#garageLearn [data-guide]')
    assert page.is_visible('#guide-overall p')
    click('[data-nav=settings]')
    click('label:has(#showTips) .tile-switch')
    assert page.is_checked('#showTips') == False
    click('[data-nav=garage]')
    page.wait_for_selector('#firstSetup')
    assert not page.is_visible('#garageLearn')
    assert not page.is_visible('#firstSetup .optional-tip')
    assert not page.is_visible('#garStatCard')
    click('[data-ride=bus]')
    click('#recordTransit')
    page.fill('#transitFields input >> nth=0','190')
    page.fill('#transitFields input >> nth=1','Example')
    page.fill('#transitFields input >> nth=2','City')
    page.fill('#transitFields input >> nth=3','2')
    click('#btnStartSim')
    click('#btnStop')
    click('#btnStop')
    page.wait_for_selector('#skipRecall')
    assert 'Bus 190 · Example City · Gen 2' in page.inner_text('#transitName')
    click('#skipRecall')
    click('#transitName')
    page.fill('#editTransitFields input >> nth=3','3')
    click('#saveTransit')
    page.wait_for_selector('#transitStatus:text("Saved")')
    assert 'Gen 3' in page.inner_text('#transitName')
    click('[data-nav=garage]')
    click('[data-ride=train]')
    click('#recordTransit')
    assert page.input_value('#transitFields input >> nth=0') == ''
    click('[data-nav=garage]')
    click('[data-ride=car]')
    page.evaluate('''async () => {
        const db = await import('./storage.js');
        for (const [i,mode,transit] of [
          [1,'bus',{service:'12',model:'Older'}],
          [2,'bus',{service:'190',brand:'Example',model:'City',generation:'3',fleet:'private'}],
          [3,'train',{line:'Example Line',model:'Metro'}]
        ]) await db.saveJourney({journey_id:'example'+i,mode,source:'pwa_live',transit,
              started_at_iso:'2020-01-0'+i+'T00:00:00Z',summary:{},duration_s:20});
    }''')
    page.reload()
    page.wait_for_selector('[data-ride=train].active')
    assert not page.is_checked('#showTips')
    click('[data-ride=bus]')
    assert page.locator('#recentTransit details').count() == 2
    click('#recentTransit details:first-child summary')
    assert page.is_visible('#recentTransit details:first-child button')
    click('[data-ride=bus]')
    click('#recordTransit')
    inputs = page.locator('#transitFields input')
    assert inputs.evaluate_all('xs=>xs.map(x=>x.value)') == ['190','Example','City','3','']
    page.select_option('#previousRide','1')
    assert inputs.nth(2).input_value() == 'Older'
    page.select_option('#previousRide','')
    assert inputs.nth(2).input_value() == ''
    click('[data-mode=train]')
    assert inputs.nth(0).input_value() == 'Example Line'
    assert inputs.nth(1).input_value() == 'Metro'
    click('[data-nav=garage]')
    click('[data-ride=car]')
    click('#skipVehicle')
    assert not page.is_checked('#chkMount') and not page.is_checked('#chkMic')
    click('#btnStartSim')
    assert not page.is_visible('#hudFeelRow')
    click('#btnStop')
    click('#btnStop')
    page.wait_for_selector('#skipRecall')
    assert not page.is_visible('#tripSummary') and not page.is_visible('#ratingGroup')
    assert not page.is_visible('#motionReplay')
    page.select_option('#comfortValue','4')
    click('#saveComfort')
    page.wait_for_selector('#tripSummary')
    click('[data-nav=settings]')
    click('label:has(#motionFocus) .tile-switch')
    assert page.is_checked('#motionFocus') == True
    page.select_option('#experienceDetail','advanced')
    click('[data-nav=journeys]')
    sample = page.locator('.saved-item-content').filter(has_text='BYD M6 (Sample)').first
    sample.wait_for()
    sample.locator('.motion-only.pill').wait_for()
    assert 'Mixed Comfort' in sample.text_content() and 'Watch' not in sample.text_content(), sample.inner_text()
    sample.click()
    page.wait_for_selector('#view-review:not(.loading-trip)')
    page.wait_for_selector('#revEvents button')
    page.wait_for_selector('#revLinks path', state='attached')
    assert page.locator('#revEvents').evaluate("el=>getComputedStyle(el).scrollbarWidth==='none'")
    click('#journeyMore')
    for action in ['btnShareRideCard','btnArchiveImu','btnDeleteRide','btnExportZip']:
        assert page.is_visible('#journeyActions #' + action)
    assert page.locator('#journeyActions fieldset input').count() == 5
    assert page.is_visible('#journeyActions fieldset #btnExportZip')
    page.evaluate("Object.defineProperty(navigator,'canShare',{value:()=>false,configurable:true})")
    with page.expect_download() as ride_png:
        click('#btnShareRideCard')
    assert ride_png.value.path().read_bytes().startswith(b'\x89PNG')
    click('#journeyMore')
    click('#closeActions')
    assert not page.is_visible('#btnDeleteRide')
    assert not page.is_visible('#rideRating')
    assert 'Soft body-float bias · Tentative' in page.inner_text('#tripSummary')
    assert page.locator('#tripAnalysis section > .acc-summary .section-icon').count() == 6
    assert 'detected' not in page.inner_text('#tripSummary')
    assert 'This trip · phone estimates' not in page.inner_text('#tripSummary')
    assert 'Motion alone' not in page.inner_text('#tripSummary')
    click('#tripSummary .peak-jump')
    assert not page.inner_text('#pbTimeRead').startswith('00:00')
    page.wait_for_selector('#findingNav')
    click('#findingBack')
    assert not page.is_visible('#findingNav')
    click('#btnTlOptions')
    click('#btnTlExpand')
    page.wait_for_selector('#tlFsModal:not(.hidden)')
    click('#btnCloseFs')
    page.wait_for_selector('#tlFsModal', state='hidden')
    assert page.locator('#revEvents button').evaluate_all("buttons=>buttons.every(b=>b.childNodes.length===2)")
    click('#revEvents button:first-child')
    page.locator('#revTlViewport').evaluate("el=>el.scrollIntoView({block:'center'})")
    page.wait_for_function("document.querySelector('#revTlViewport').getBoundingClientRect().top < 500")
    page.set_viewport_size({'width':844,'height':390})
    page.wait_for_selector('#fsEvents button')
    page.wait_for_selector('#fsLinks path', state='attached')
    assert page.is_visible('#btnCloseFs')
    assert page.locator('#fsTimelineCanvas').bounding_box()['width'] > 700
    page.set_viewport_size({'width':390,'height':844})
    page.wait_for_selector('#tlFsModal', state='hidden')
    event_time = page.inner_text('#pbTimeRead')
    replay = page.locator('#motionReplay')
    click('#reviewModes [aria-controls="motionReplay"]')
    replay.locator('#play').wait_for()
    assert page.is_visible('#revTimelineCanvas')
    assert page.inner_text('#pbTimeRead') == event_time
    assert replay.locator('#seat').input_value() == 'rear'
    assert replay.locator('#steering').input_value() == '1'
    replay.locator('#seat').select_option('opposite')
    replay.locator('#steering').select_option('-1')
    replay.locator('#rotate').select_option(label='Front')
    replay.locator('#rate').select_option('0.5')
    replay.locator('#scrub').evaluate("el=>{el.value='12.25';el.dispatchEvent(new Event('input'))}")
    assert '00:12' in page.inner_text('#pbTimeRead')
    replay.locator('#play').click()
    page.wait_for_function("document.querySelector('.replay-content').shadowRoot.getElementById('scrub').valueAsNumber>12.3")
    replay.locator('#play').click()
    replay.locator('#channels summary').click()
    replay.locator('#zMix').click()
    replay.locator('#presets button:last-child').click()
    replay.locator('#bands input').last.check()
    replay.locator('#mixer button').first.click()
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    click('#tripSummary [aria-controls="revDistBox"]')
    assert page.locator('.lab-bars').evaluate('el=>el===document.activeElement')
    assert page.is_visible('#motionReplay')
    page.wait_for_selector('#revHistogram output:has-text("of 59")')
    bars = page.locator('.lab-bars')
    bars.press('End')
    assert '90–100' in bars.get_attribute('aria-valuetext')
    bars.press('Home')
    assert '24 of 59' in bars.get_attribute('aria-valuetext')
    click('#reviewSpectrum > summary')
    assert page.locator('#reviewSpectrum > summary').evaluate("el=>getComputedStyle(el,'::after').content!=='none'")
    assert page.locator('#reviewSpectrum').evaluate('el=>el.open')
    click('#reviewSpectrum > summary')
    click('#explainCalm')
    click('#scoreGuide')
    page.wait_for_selector('#labReturnToTrip')
    click('#labReturnToTrip')
    page.wait_for_selector('#view-review:not(.hidden)')
    click('[data-nav=lab]')
    page.wait_for_selector('#labCompare')
    assert page.locator('#labJourneySel').count() == 0
    assert not page.is_visible('#labReturnToTrip')
    assert page.locator('#labWf svg').count() == 1
    click('#labCompare')
    page.wait_for_selector('#view-compare')
    click('[data-nav=lab]')
    click('#labSegments')
    page.wait_for_selector('#view-segments')
    assert page.locator('[data-nav=lab]').evaluate("el=>el.classList.contains('active')")
    click('[data-nav=garage]')
    page.wait_for_selector('#view-garage')
    page.fill('#newBrand','Land Rover')
    page.fill('#newModel','Range Rover Sport')
    click('#saveNewCar')
    page.wait_for_selector('#garageRecord')
    assert page.inner_text('#garCarChips strong') == 'Land Rover Range Rover Sport'
    click('#garageEdit > summary')
    assert page.input_value('#garBrand') == 'Land Rover'
    assert page.input_value('#garModel') == 'Range Rover Sport'
    click('#btnSaveGarage')
    page.wait_for_selector('#garMsg')
    click('#garageRecord')
    assert page.inner_text('#recordVehicleName') == 'Land Rover Range Rover Sport'
    click('#btnSetupGarage')
    click('#pickerAdd')
    page.fill('#newBrand','BYD')
    page.fill('#newModel','M6')
    click('#saveNewCar')
    page.wait_for_selector('#carPicker', state='hidden')
    assert page.inner_text('#recordVehicleName') == 'BYD M6'
    click('#btnSetupGarage')
    click('#pickerSkip')
    assert page.inner_text('#recordVehicleName') == 'Test Car'
    click('#btnStartSim')
    click('#btnStop')
    click('#btnStop')
    page.wait_for_selector('#skipRecall')
    assert page.evaluate('''async () => {
      const db=await import('./storage.js');
      const ride=(await db.listJourneys()).find(j=>j.source==='pwa_simulator' && j.mode==='car');
      return !ride.car_id && ride.is_test_car && ride.vehicle_name==='Test Car' && !ride.loadout_epoch_id && !ride.powertrain;
    }''')
    click('#skipRecall')
    page.goto(url)
    page.reload()
    page.wait_for_selector('#garageRecord')
    page.wait_for_selector('#garCarChips .active')
    assert page.inner_text('#garCarChips .active strong') == 'BYD M6'
    assert page.locator('#garageRecord use').get_attribute('href') == '#ico-record'
    photo = b'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="navy"/><circle cx="400" cy="300" r="120" fill="orange"/></svg>'
    page.set_input_files('#garAvatarInput',{'name':'test.svg','mimeType':'image/svg+xml','buffer':photo})
    page.wait_for_selector('#savePhoto:enabled')
    before = page.locator('#photoTile').evaluate('c=>c.toDataURL()')
    page.locator('#photoZoom').evaluate("el=>{el.value=2;el.dispatchEvent(new Event('input'))}")
    page.locator('#photoCard').press('ArrowRight')
    assert page.locator('#photoTile').evaluate('c=>c.toDataURL()') != before
    click('#savePhoto')
    page.wait_for_selector('#photoEditor',state='hidden')
    page.reload()
    page.wait_for_selector('#garAvatarBox.framed img')
    assert page.locator('#garCarChips .active img.framed').count() == 1
    click('#garAvatarBox')
    page.wait_for_selector('#savePhoto:enabled')
    assert page.input_value('#photoZoom') == '2'
    click('#resetPhoto')
    click('#cancelPhoto')
    assert page.evaluate("""async () => {
      const db = await import('./storage.js');
      const g = await db.getGarageState();
      const car = g.cars.find(c=>c.car_id===g.active_car_id);
      return car.avatar_crop.zoom===2 && car.avatar_crop.x>.5 && car.avatar_source instanceof Blob;
    }""")
    click('#garageRecord')
    click('#btnSetupGarage')
    click('#pickerList button:has-text("Land Rover")')
    page.wait_for_selector('#carPicker',state='hidden')
    assert page.inner_text('#recordVehicleName') == 'Land Rover Range Rover Sport'
    click('[data-nav=settings]')
    click('label:has(#rememberTab) .tile-switch')
    assert page.is_checked('#rememberTab') == True
    click('[data-nav=setup]')
    page.goto(url)
    page.reload()
    page.wait_for_selector('#btnSetupGarage')
    assert page.inner_text('#recordVehicleName') == 'Land Rover Range Rover Sport'
    page.evaluate(fixture)
    page.goto(url+'#journeys')
    page.reload()
    click('[data-nav=garage]')
    click('#garCarChips button:has-text("Second CANARY")')
    page.wait_for_selector('#garageRecent button')
    click('#garCarChips button:has-text("First")')
    page.wait_for_selector('#garageRecent',state='hidden')
    click('[data-nav=journeys]')
    page.locator('.saved-item-content').filter(has_text='Second CANARY').first.click()
    click('#tripSummary button:has-text("Replay")')
    assert '00:30' in page.inner_text('#pbTimeRead')
    click('#rateRide')
    page.select_option('#comfortValue','5')
    click('#saveComfort')
    page.wait_for_selector('#comfortStatus:text("Saved")')
    click('#closeRating')
    click('#tripSummary button:has-text("See all")')
    page.wait_for_selector('#previewVehicle:enabled')
    assert page.inner_text('#garCardName') == 'Second CANARY'
    assert 'Provisional' in page.inner_text('#garCardClass')
    assert page.locator('#garCardBars .metric-evidence:visible').count() == 3
    for width in [320,390,1280]:
        page.set_viewport_size({'width':width,'height':844})
        page.emulate_media(color_scheme='dark' if width == 390 else 'light')
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    page.set_viewport_size({'width':390,'height':844})
    click('#garCardBars [data-gar-info=corner]')
    click('#scoreGuide')
    assert page.is_visible('#guide-corner p')
    assert page.is_visible('#guide-corner summary')
    page.go_back()
    page.wait_for_selector('#previewVehicle:enabled')
    page.context.set_offline(True)
    click('#previewVehicle')
    assert 'CANARY' not in page.inner_text('#vehiclePreview')
    click('#closeVehicle')
    click('#previewVehicle')
    with page.expect_download() as download:
        click('#downloadVehicle')
    assert download.value.suggested_filename == 'ride-comfort.png'
    png = download.value.path().read_bytes()
    assert png.startswith(b'\x89PNG') and b'CANARY' not in png and b'eXIf' not in png
    click('#closeVehicle')
    click('#returnToTrip')
    page.wait_for_function("document.querySelector('#pbTimeRead').textContent.includes('00:30')")
    page.wait_for_selector('#view-review:not(.loading-trip)')
    click('#reviewModes [aria-controls="motionReplay"]')
    replay.locator('#status').filter(has_text='archived').wait_for()
    click('#reviewModes [aria-controls="tripRoute"]')
    click('#rateRide')
    assert page.input_value('#comfortValue') == '5'
    assert page.is_visible('[data-rate=queasy].active')
    click('#clearComfort')
    page.wait_for_selector('#comfortStatus:text("cleared")')
    assert page.evaluate("""async () => {
      const db=await import('./storage.js');
      const {journey}=await db.getJourney('fixture');
      return !journey.comfort_feedback && journey.passenger_rating==='queasy'
        && (await db.getGarageState()).active_car_id==='one';
    }""")
    click('#closeRating')
    await_peaks = """async () => {
      const db=await import('./storage.js');
      await db.saveJourney({journey_id:'peaks',source:'test',started_at_iso:'2020-02-01T00:00:00Z',
        mode:'car',vehicle_name:'Two peaks',duration_s:60,raw_imu_archived:true,archived_handling:[]},
        Array.from({length:60},(_,t)=>({t,nausea_proxy:(t>=10&&t<16)||(t>=40&&t<46)?80:15})));
    }"""
    page.evaluate(await_peaks)
    click('[data-nav=journeys]')
    page.locator('.saved-item-content').filter(has_text='Two peaks').first.click()
    click('#tripSummary .peak-jump')
    assert '00:07' in page.inner_text('#pbTimeRead')
    assert '1/2' in page.inner_text('#findingTime')
    click('#findingNext')
    assert '00:37' in page.inner_text('#pbTimeRead')
    click('#findingPrev')
    click('#findingBack')
    assert '00:07' in page.inner_text('#pbTimeRead')
    assert page.locator('#tripSummary .peak-jump').evaluate('el=>el===document.activeElement')
    click('[data-nav=journeys]')
    page.wait_for_selector('.saved-item-content')
    click('#btnToggleSelect')
    click('#btnSelectAll')
    page.wait_for_selector('#btnExportSelected:enabled')
    count = int(page.inner_text('#btnExportSelected').split('(')[1].split(')')[0])
    assert count >= 2
    click('#btnExportSelected')
    click('input[name=bulkExpFmt][value=zip]')
    downloads = []
    page.on('download', downloads.append)
    click('#btnConfirmBulkExp')
    for _ in range(100):
        if len(downloads) >= count:
            break
        page.wait_for_timeout(150)
    assert len(downloads) == count, (len(downloads), count)
    from zipfile import ZipFile
    for item in downloads:
        with ZipFile(item.path()) as archive:
            assert archive.testzip() is None and 'Metadata.json' in archive.namelist()
    print('PASS individual archives', count)
    assert not errors, errors
    print('PASS feedback, segments, Garage, linked ride, offline PNG, return and independent clear')
    page.context.close()


if __name__ == '__main__':
    Shell.old = False
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Shell, directory='pwa')) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as pw:
                check(pw.chromium.launch(channel='chrome'), f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
