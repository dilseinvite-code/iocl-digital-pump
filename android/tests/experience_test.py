from pathlib import Path
from playwright.sync_api import sync_playwright
import base64, io, zipfile
root=Path(__file__).resolve().parent
assets=root.parent/'app/src/main/assets'
output=root.parent/'test-output'
output.mkdir(exist_ok=True)
mock=(root/'experience-fixtures.js').read_text()
errors=[]
def assert_view(page,name):
    assert page.locator(f'#{name}-view').is_visible(),name
    for other in ['reports','details','export']:
        if other!=name: assert not page.locator(f'#{other}-view').is_visible(),other
    assert page.locator(f'[data-progress="{name}"]').get_attribute('aria-current')=='step'
def select(page,kind):
    loc=page.locator(f'[data-kind="{kind}"]')
    if not loc.is_visible():
        loc.locator('xpath=ancestor::details').locator('summary').click()
    loc.click()
    assert_view(page,'details')
def login(page):
    page.locator('#email').fill('fixture@example.invalid')
    page.locator('#password').fill('not-real')
    page.locator('#signin').click()
    page.locator('#home').wait_for(state='visible')
    page.wait_for_function("!document.querySelector('#logout').disabled")
    assert_view(page,'reports')
with sync_playwright() as p:
    browser=p.chromium.launch(headless=True,args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':393,'height':852},is_mobile=True,device_scale_factor=1,has_touch=True,reduced_motion='reduce')
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script(mock)
    page.route('**/*',lambda route:route.continue_() if route.request.url.startswith('file:') else route.abort())
    page.goto((assets/'index.html').resolve().as_uri())
    page.screenshot(path=str(output/'01-login.png'),full_page=True)
    login(page)
    assert page.locator('.report-choice:visible').count()==3
    assert page.locator('.accordion:visible').count()==3
    page.screenshot(path=str(output/'02-reports.png'),full_page=True)
    for kind in ['DAY','MONTH','OPS','STOCK','FINANCE','PAYROLL','PAYMENT','COCO','REGION']:
        select(page,kind)
        if kind in ['MONTH','OPS','PAYROLL','PAYMENT','REGION']:
            page.locator('#month').fill('2026-11')
        else:
            page.locator('#date').fill('2026-11-24')
        if kind=='DAY':page.screenshot(path=str(output/'03-details.png'),full_page=True)
        page.locator('#retrieve').click()
        page.locator('#output').wait_for(state='visible',timeout=20000)
        assert_view(page,'export')
        if kind=='DAY':
            page.screenshot(path=str(output/'04-download.png'),full_page=True)
            assert page.evaluate('reportExperienceBack()')
            assert_view(page,'details')
            page.locator('#date').fill('2026-11-25')
            assert not page.locator('#output').is_visible()
            page.locator('#date').fill('2026-11-24')
            page.locator('#retrieve').click()
            page.locator('#output').wait_for(state='visible')
            assert_view(page,'export')
        page.locator('#report-summary summary').click()
        assert page.locator('#metrics').inner_text()
        for fmt,btn in [('pdf','pdf'),('xlsx','excel')]:
            page.locator('#'+btn).click()
            page.wait_for_function("document.querySelector('#status').textContent.includes('File saved successfully')")
            saved=page.evaluate('saved[saved.length-1]')
            raw=base64.b64decode(saved['raw'])
            assert saved['name'].endswith('.'+fmt)
            if fmt=='pdf':assert raw.startswith(b'%PDF')
            else:
                with zipfile.ZipFile(io.BytesIO(raw)) as z:assert 'xl/workbook.xml' in z.namelist()
        page.locator('#choose-another').click()
        assert_view(page,'reports')
        print(kind,'two exports, navigation PASS',flush=True)
    select(page,'REGION')
    page.evaluate("window.denyId='b'")
    page.locator('#retrieve').click()
    page.wait_for_function("document.querySelector('#status').textContent === 'Denied'")
    assert_view(page,'details')
    assert not page.locator('#output').is_visible()
    assert page.locator('#pdf').is_disabled()
    assert page.evaluate('reportExperienceBack()')
    assert_view(page,'reports')
    page.locator('#logout').click()
    page.locator('#login').wait_for(state='visible')
    page.evaluate('window.limited=true')
    login(page)
    page.wait_for_function("document.querySelector('[data-kind=OPS]').hidden")
    assert page.locator('.report-choice:visible').count()==2
    assert page.locator('.accordion:visible').count()==0
    select(page,'DAY')
    assert page.locator('#outlet option').count()==1
    assert not page.locator('#outlet-search').is_visible()
    assert page.evaluate('reportExperienceBack()')
    assert_view(page,'reports')
    for w in [320,393,768]:
        page.set_viewport_size({'width':w,'height':850})
        assert page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'),w
    print('Permissions, denied retrieval, logout, Android-style Back and responsive widths PASS',flush=True)
    assert not errors,errors
    browser.close()
