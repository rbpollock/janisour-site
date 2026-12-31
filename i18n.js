/* Janisour i18n — English / 한국어 / فارسی.
   Language order: ?lang= → saved preference → server country hint → browser
   language → timezone → English. Farsi sets dir="rtl". UI strings are
   translated in place (text nodes + placeholder/title/aria-label) and new DOM
   is handled by a MutationObserver; dynamic counts use pattern rules. */
(() => {
  'use strict';
  const LANGS = ['en', 'ko', 'fa'];
  const META = {
    en: { label: 'EN', name: 'English', dir: 'ltr' },
    ko: { label: '한', name: '한국어', dir: 'ltr' },
    fa: { label: 'فا', name: 'فارسی', dir: 'rtl' },
  };

  const T = {
    ko: {
      'Highlights': '하이라이트', 'Room': '룸', 'Index': '인덱스', 'About': '소개', 'Admin': '관리', 'Connect': '연결',
      'All platforms': '모든 플랫폼', 'For sale only': '판매 중만', 'Not owned': '미소유', 'Sort': '정렬', 'Newest': '최신순', 'Oldest': '오래된순',
      'A–Z': 'A–Z', 'Price: low → high': '가격: 낮은순 → 높은순', 'Price: high → low': '가격: 높은순 → 낮은순',
      'Works': '작품', 'Collections': '컬렉션', 'New': '신규', 'Show more': '더 보기', 'All works': '모든 작품',
      'Close': '닫기', 'Close ×': '닫기 ×', 'Close About': '소개 닫기', 'Close highlight': '하이라이트 닫기',
      'No works match this filter.': '이 필터에 맞는 작품이 없습니다.',
      'Tap a thumbnail to open it · tap a collection to focus it · Esc closes': '썸네일을 탭하면 열리고 · 컬렉션을 탭하면 집중되며 · Esc로 닫습니다',
      'Search title, collection, description…': '제목, 컬렉션, 설명 검색…',
      'applicable / total': '적용 / 전체', 'for sale': '판매 중', 'not owned': '미소유', 'Connect your wallet to filter by ownership': '소유권으로 필터링하려면 지갑을 연결하세요', 'About Janis': 'Janis 소개',
      'Show all works': '모든 작품 보기', 'Created': '제작일', 'Editions': '에디션', 'Owners': '소유자',
      'Token': '토큰', 'motion': '모션', 'Sound on': '소리 켜기', 'Sound off': '소리 끄기',
      'Order a fine-art print': '파인아트 프린트 주문',
      'Archival giclée · ships worldwide · from our print partner': '아카이벌 지클레 · 전 세계 배송 · 프린트 파트너 제공',
      'Copy link': '링크 복사', 'Link copied': '링크 복사됨', 'Hide from site': '사이트에서 숨기기',
      'Confirm hide?': '숨길까요?', 'Hiding…': '숨기는 중…', 'Hidden from the site': '사이트에서 숨김',
      'Could not hide this work': '이 작품을 숨길 수 없습니다',
      'Previous work': '이전 작품', 'Next work': '다음 작품',
      'Buy now': '지금 구매', 'Buy now ·': '지금 구매 ·', 'Confirm purchase ·': '구매 확인 ·',
      'Buy on objkt ↗': 'objkt에서 구매 ↗', 'Bid on transient.xyz ↗': 'transient.xyz에서 입찰 ↗',
      'Listed on objkt': 'objkt에 등록됨', 'Not listed — make an offer on objkt.com': '미등록 — objkt.com에서 제안하기',
      'Not currently listed on transient.xyz': '현재 transient.xyz에 등록되지 않음',
      '· objkt order book': '· objkt 오더북', '· transient.xyz': '· transient.xyz',
      'Ethereum checkout on transient.xyz opens on their site — in-wallet order book here is next.': '이더리움 결제는 transient.xyz 사이트에서 열립니다 — 지갑 내 오더북은 다음 단계입니다.',
      'Live auction · reserve ': '경매 중 · 최저가 ', 'Listed · ': '등록가 · ',
      'Connecting wallet…': '지갑 연결 중…', 'Connect Tezos wallet & buy': 'Tezos 지갑 연결하고 구매',
      'Tezos': 'Tezos', 'Eth': 'Eth', 'Signing…': '서명 중…', 'Wallet connection cancelled': '지갑 연결 취소됨',
      'Wallet bundle missing': '지갑 번들 없음', 'Could not load wallet bundle': '지갑 번들을 불러올 수 없음',
      'Wallet unavailable': '지갑을 사용할 수 없음', 'Loading…': '불러오는 중…', 'Loading wallet…': '지갑 불러오는 중…',
      'Approve the connection in your Tezos wallet…': 'Tezos 지갑에서 연결을 승인하세요…',
      'Wallet not connected.': '지갑이 연결되지 않았습니다.',
      'Confirm the transaction in your wallet…': '지갑에서 거래를 확인하세요…',
      'Ready to buy': '구매 준비 완료', 'Click confirm, then approve in your wallet.': '확인을 누른 뒤 지갑에서 승인하세요.',
      'Purchase submitted ·': '구매 제출됨 ·', 'Purchase failed:': '구매 실패:',
      'No cached image for this work': '이 작품의 캐시된 이미지가 없습니다', 'Quote failed': '견적 실패',
      'Quote unavailable': '견적을 사용할 수 없음', 'Calculating…': '계산 중…',
      'Size': '크기', 'Paper': '용지', 'Quantity': '수량', 'Ship to': '배송 국가', 'Full name': '이름',
      'Email': '이메일', 'Street address': '도로명 주소', 'Apartment, suite (optional)': '아파트, 호수 (선택)',
      'City': '도시', 'State / region': '주 / 지역', 'Postal code': '우편번호', 'Total': '합계', 'Shipping': '배송비',
      'Place print order': '프린트 주문하기', 'Order placed': '주문 완료', 'Order failed': '주문 실패',
      'Placing print order…': '프린트 주문 중…', 'Print request received': '프린트 요청 접수됨',
      'Fine-art print': '파인아트 프린트', 'Fine-art print · ': '파인아트 프린트 · ',
      'archival giclée · print on demand': '아카이벌 지클레 · 주문 제작',
      'Loading print options…': '프린트 옵션 불러오는 중…',
      'Could not load print options. Please try again.': '프린트 옵션을 불러올 수 없습니다. 다시 시도하세요.',
      'Please fill in name, email, street address, city and postal code.': '이름, 이메일, 주소, 도시, 우편번호를 입력하세요.',
      'Highlight': '하이라이트', 'Photos': '사진', 'Video': '영상', 'Selected words': '선택된 문장', 'View': '보기',
      'Highlight photo': '하이라이트 사진',
      'Recognition': '수상 및 인정',
      'Awards, selections and milestones — tap any entry to open photos, words and links.': '수상, 선정, 이정표 — 항목을 탭하면 사진, 문장, 링크가 열립니다.',
      '← Gallery': '← 갤러리', '← Back to the full wall': '← 전체 월로 돌아가기',
      'No highlights published yet.': '아직 게시된 하이라이트가 없습니다.',
      'Back to the gallery →': '갤러리로 돌아가기 →',
      // admin
      'Janisour · Content': 'Janisour · 콘텐츠', 'Organisation': '구성', 'Print': '인쇄', 'Catalogue': '카탈로그',
      'View site ↗': '사이트 보기 ↗', 'Identity': '아이덴티티', 'Kicker / title': '키커 / 제목', 'Handle': '핸들',
      'Name (large heading)': '이름 (큰 제목)', 'Tagline': '태그라인',
      'Paragraphs (blank line between)': '문단 (빈 줄로 구분)', 'Contact line (optional)': '연락처 줄 (선택)',
      'Footer line': '푸터 줄', 'Links': '링크', '+ Add link': '+ 링크 추가', 'Save About': '소개 저장',
      '↑ ↓ reorder · rename in place · untick to hide from the site': '↑ ↓ 순서 변경 · 이름 편집 · 해제하면 사이트에서 숨김',
      'Order': '순서', 'Display name': '표시 이름', 'Visible': '표시', 'Hidden works': '숨긴 작품',
      'Default view': '기본 보기', 'Platform': '플랫폼', 'Collection': '컬렉션', 'Availability': '판매 여부',
      'Admin wallets': '관리 지갑', 'Add': '추가',
      'Allowlisted wallets see the Admin link on the wall and can sign in to edit here.': '허용된 지갑은 월에 관리 링크가 보이고 여기서 로그인해 편집할 수 있습니다.',
      'Save organisation': '구성 저장', 'Awards, highlights & accomplishments': '수상, 하이라이트 & 업적',
      'Listed on the': '게시 위치:', '/highlights': '/highlights',
      'page and shown as the bright floating block on the gallery wall. Order = display order.': '페이지 및 갤러리 월의 밝은 플로팅 블록. 순서 = 표시 순서.',
      'Add highlight': '하이라이트 추가', 'Save highlights': '하이라이트 저장', 'Print orders': '프린트 주문',
      'Product sheet': '제품 시트', 'Recent print requests': '최근 프린트 요청', 'Rescan sources': '소스 다시 스캔',
      'Re-scan catalogue': '카탈로그 다시 스캔', 'Sources': '소스',
      'Title': '제목', 'Date': '날짜', 'Slug (optional — from title)': '슬러그 (선택 — 제목에서 생성)',
      'Short version (bright floating block on the wall)': '짧은 버전 (월의 밝은 플로팅 블록)', 'Description': '설명',
      'Videos': '영상', 'Testimonials / quotes / selected comments': '추천사 / 인용 / 선택된 댓글',
      'Add photo': '사진 추가', 'Add video': '영상 추가', 'Add quote': '인용 추가', 'Add link': '링크 추가', 'Upload': '업로드',
      'No photos yet.': '아직 사진이 없습니다.', 'No videos yet.': '아직 영상이 없습니다.', 'No quotes yet.': '아직 인용이 없습니다.',
      'No links yet.': '아직 링크가 없습니다.', 'Done editing': '편집 완료',
      'No highlights yet. Add awards, selections or milestones to feature them on the site.': '아직 하이라이트가 없습니다. 수상, 선정, 이정표를 추가해 사이트에 소개하세요.',
      'Editing:': '편집:', 'Removed — press Save highlights to apply': '삭제됨 — 적용하려면 하이라이트 저장을 누르세요',
      'Photo uploaded ✓ — press Save highlights to publish': '사진 업로드됨 ✓ — 게시하려면 하이라이트 저장을 누르세요',
      'Video uploaded ✓ — press Save highlights to publish': '영상 업로드됨 ✓ — 게시하려면 하이라이트 저장을 누르세요',
      'Uploading photo…': '사진 업로드 중…', 'Uploading video…': '영상 업로드 중…',
      'Image is too large even after compression.': '압축 후에도 이미지가 너무 큽니다.',
      'Upload returned no image URL.': '업로드에서 이미지 URL이 반환되지 않았습니다.',
      'Upload returned no video URL.': '업로드에서 영상 URL이 반환되지 않았습니다.',
      'Could not read the video file.': '영상 파일을 읽을 수 없습니다.', 'Use an MP4 video.': 'MP4 영상을 사용하세요.',
      'Video is larger than 2.6 MB — paste a hosted video URL instead.': '영상이 2.6 MB를 넘습니다 — 대신 호스팅된 영상 URL을 붙여넣으세요.',
      'Saving…': '저장 중…', 'Saved ✓': '저장됨 ✓',
      'Saved ✓ The site uses this on next load.': '저장됨 ✓ 다음 로드부터 사이트에 반영됩니다.',
      'Saved & published to Storyblok ✓ Live on the site within a minute.': 'Storyblok에 저장 및 게시됨 ✓ 1분 이내 사이트에 반영됩니다.',
      'Sign in with an admin wallet to edit.': '편집하려면 관리 지갑으로 로그인하세요.',
      'Sign in above to edit the organisation.': '조직을 편집하려면 위에서 로그인하세요.',
      'Organisation is managed in Storyblok.': '조직은 Storyblok에서 관리됩니다.',
      'Open Storyblok editor ↗': 'Storyblok 편집기 열기 ↗',
      'Sign in above to edit the About story.': '소개 스토리를 편집하려면 위에서 로그인하세요.',
      'About is managed in Storyblok.': '소개는 Storyblok에서 관리됩니다.',
      'Sign in above to edit highlights.': '하이라이트를 편집하려면 위에서 로그인하세요.',
      'Highlights are managed in Storyblok.': '하이라이트는 Storyblok에서 관리됩니다.',
      'Sign in with an admin wallet to view print orders saved in Storyblok.': 'Storyblok에 저장된 프린트 주문을 보려면 관리 지갑으로 로그인하세요.',
      'Sign in with an admin wallet to view print orders.': '프린트 주문을 보려면 관리 지갑으로 로그인하세요.',
      'Re-scanning sources…': '소스 다시 스캔 중…', 'Starting…': '시작 중…', 'Failed:': '실패:',
      'Connect an admin wallet first.': '먼저 관리 지갑을 연결하세요.',
      'This wallet is not on the admin allowlist.': '이 지갑은 관리 허용 목록에 없습니다.',
      'Wallet bundle is missing sign support — reload the page.': '지갑 번들에 서명 기능이 없습니다 — 페이지를 새로고침하세요.',
      'Requesting a one-time challenge…': '일회용 챌린지 요청 중…',
      'Confirm the signature request in your wallet (free — not a transaction)…': '지갑에서 서명 요청을 확인하세요 (무료 — 거래 아님)…',
      'Verifying signature…': '서명 확인 중…', 'Signed in ✓': '로그인됨 ✓', 'Sign in as': '로그인:',
      'Approve the connection in your wallet…': '지갑에서 연결을 승인하세요…',
      'That wallet is not an admin wallet.': '그 지갑은 관리 지갑이 아닙니다.',
      'Enter a valid Tezos address.': '올바른 Tezos 주소를 입력하세요.',
      'Move up': '위로 이동', 'Move down': '아래로 이동', 'Remove highlight': '하이라이트 삭제',
      'Show again': '다시 표시', 'Work shown again': '작품이 다시 표시됨',
      'No hidden works. Use “Hide from site” on a work’s detail view to hide it.': '숨긴 작품이 없습니다. 작품 상세 보기의 “사이트에서 숨기기”를 사용하세요.',
      'For sale': '판매 중', 'Missing images': '누락 이미지', 'Provider': '제공자', 'Requests logged': '기록된 요청',
      'Currency': '통화', 'Sizes': '크기', 'Base': '기본가', 'Papers (add-on)': '용지 (추가)', 'Prodigi SKU': 'Prodigi SKU',
      'Reference': '참조', 'Artwork': '작품', 'Spec': '사양', 'Mode': '모드', 'When': '시각', 'Endpoint': '엔드포인트',
      'Studio requests (lab not connected)': '스튜디오 요청 (랩 미연결)', 'Prodigi (live)': 'Prodigi (실서비스)',
      'No print requests yet. They appear here when someone completes the print order dialog on the site.': '아직 프린트 요청이 없습니다. 사이트에서 프린트 주문을 완료하면 여기에 표시됩니다.',
      'Source': '소스', 'Back to the gallery': '갤러리로 돌아가기', 'Language': '언어',
      'objkt order book': 'objkt 오더북', 'Content:': '콘텐츠:', 'Local files': '로컬 파일', 'Source:': '소스:',
      'Storyblok editor ↗': 'Storyblok 편집기 ↗', 'Sign in': '로그인', 'Storyblok · inline editing': 'Storyblok · 인라인 편집',
      'Edit': '편집', 'None': '없음', 'Sign out': '로그아웃',
      'Caption (optional)': '캡션 (선택)', 'Paste an image URL or upload →': '이미지 URL 붙여넣기 또는 업로드 →',
      'Paste an MP4 URL or upload (under 3 MB) →': 'MP4 URL 붙여넣기 또는 업로드 (3MB 미만) →',
      'One or two lines — e.g. Selected artist for the 2024 edition.': '한두 줄 — 예: 2024 에디션 선정 작가.',
      'Full story. Blank line between paragraphs.': '전체 이야기. 문단 사이에 빈 줄을 넣으세요.',
      'e.g. NFT NYC — Selected Artist': '예: NFT NYC — 선정 작가', 'auto': '자동', '2024 / November 2026': '2024 / 2026년 11월',
      'Quote / testimonial / selected comment': '인용 / 추천사 / 선택된 댓글', 'Attribution (optional)': '출처 (선택)',
      'Label (e.g. Instagram)': '라벨 (예: Instagram)', 'Label (e.g. View artwork)': '라벨 (예: 작품 보기)',
      'Hidden': '숨김', 'Hidden items': '숨긴 항목', 'Reason': '사유', '(untitled)': '(제목 없음)',
      'Translations (optional)': '번역 (선택)', 'Translations — leave blank to fall back to English.': '번역 — 비워 두면 영어로 표시됩니다.',
      'Photo': '사진', 'Quote': '인용', 'Link': '링크', 'Caption': '캡션', 'Video caption': '영상 캡션', 'Photo caption': '사진 캡션',
      'Photo captions': '사진 캡션', 'Video captions': '영상 캡션', 'Quotes': '인용', 'Link labels': '링크 라벨',
      'Help': '도움말', 'How to add highlights': '하이라이트 추가 방법',
      'A step-by-step walkthrough of the admin Highlights tab: signing in, adding and editing a highlight, filling in fields, adding translations and saving it to the site.': '관리자 하이라이트 탭을 단계별로 안내합니다: 로그인, 하이라이트 추가 및 편집, 필드 입력, 번역 추가, 사이트에 저장까지.',
      'Watch with Farsi audio ↗': '페르시아어 오디오로 보기 ↗',
      'Watch original (English audio) ↗': '원본 보기 (영어 오디오) ↗',
      'Handoff — full control of janisour.com': '인수인계 — janisour.com 전체 제어',
      'Steps for Janis to take over Storyblok, Vercel, GitHub, the Gandi domain and Gandi Webmail — visible to signed-in admins only.': '스토리블록, 버셀, 깃허브, 간디 도메인, 간디 웹메일을 Janis에게 인계하는 단계 — 로그인한 관리자만 볼 수 있습니다.',
      'Open in Farsi ↗': '페르시아어로 열기 ↗',
      'Open in English ↗': '영어로 열기 ↗',
      'Owned': '소유 중', 'Confirming…': '확인 중…',
      'Burned · 0 owners': '소각됨 · 소유자 0명', 'Hidden manually': '수동으로 숨김',
      'Auto-hidden works have 0 owners on-chain (burned). Manually hidden works can be restored here or on the Organisation tab.': '자동 숨김 작품은 온체인 소유자가 0명입니다(소각됨). 수동으로 숨긴 작품은 여기 또는 구성 탭에서 복원할 수 있습니다.',
      'No hidden items. Works burned on-chain (0 owners) hide automatically, and “Hide from site” on a work hides it manually.': '숨긴 항목이 없습니다. 온체인에서 소각된(소유자 0명) 작품은 자동으로 숨겨지며, 작품의 “사이트에서 숨기기”로 수동 숨김할 수 있습니다.',
      'Hidden items are not available.': '숨긴 항목을 불러올 수 없습니다.',
      'Sign in with your admin wallet to view hidden items.': '숨긴 항목을 보려면 관리 지갑으로 로그인하세요.',
      'archival giclée': '아카이벌 지클레', 'print on demand': '주문 제작', 'matte fine art': '매트 파인아트',
      'satin': '새틴', 'classic photo': '클래식 포토', 'Subtotal': '소계',
      'Fine-art prints are produced on demand by our partner lab, shipped rolled in a sturdy tube, worldwide. Allow 5–8 business days for production plus shipping. Orientation (portrait / landscape / square) is matched to the artwork; images are printed full-bleed with a small white border.': '파인아트 프린트는 파트너 랩에서 주문 후 제작되며 튼튼한 튜브에 말아 전 세계로 배송됩니다. 제작에 5–8 영업일이 소요될 수 있으며 해외 배송 기간이 추가됩니다. 방향(세로 / 가로 / 정사각형)은 작품에 맞춰지고, 이미지는 작은 흰 여백을 둔 풀블리드로 인쇄됩니다.',
      'Sign in with an admin wallet above to view print orders saved in Storyblok.': 'Storyblok에 저장된 프린트 주문을 보려면 위에서 관리 지갑으로 로그인하세요.',
    },
    fa: {
      'Highlights': 'برجسته‌ها', 'Room': 'اتاق', 'Index': 'فهرست', 'About': 'درباره', 'Admin': 'مدیریت', 'Connect': 'اتصال',
      'All platforms': 'همه پلتفرم‌ها', 'For sale only': 'فقط فروشی', 'Not owned': 'مالک نیستم', 'Sort': 'مرتب‌سازی', 'Newest': 'جدیدترین', 'Oldest': 'قدیمی‌ترین',
      'A–Z': 'A–Z', 'Price: low → high': 'قیمت: کم به زیاد', 'Price: high → low': 'قیمت: زیاد به کم',
      'Works': 'آثار', 'Collections': 'مجموعه‌ها', 'New': 'تازه', 'Show more': 'نمایش بیشتر', 'All works': 'همه آثار',
      'Close': 'بستن', 'Close ×': 'بستن ×', 'Close About': 'بستن درباره', 'Close highlight': 'بستن برجسته',
      'No works match this filter.': 'اثری با این فیلتر مطابقت ندارد.',
      'Tap a thumbnail to open it · tap a collection to focus it · Esc closes': 'برای باز کردن روی تصویر بزنید · برای انتخاب مجموعه روی آن بزنید · Esc می‌بندد',
      'Search title, collection, description…': 'جستجوی عنوان، مجموعه، توضیح…',
      'applicable / total': 'قابل اعمال / کل', 'for sale': 'فروشی', 'not owned': 'مالک نیستم', 'Connect your wallet to filter by ownership': 'برای فیلتر بر اساس مالکیت، کیف پول خود را متصل کنید', 'About Janis': 'درباره Janis',
      'Show all works': 'نمایش همه آثار', 'Created': 'تاریخ ساخت', 'Editions': 'نسخه‌ها', 'Owners': 'دارندگان',
      'Token': 'توکن', 'motion': 'متحرک', 'Sound on': 'صدا روشن', 'Sound off': 'صدا خاموش',
      'Order a fine-art print': 'سفارش چاپ هنری',
      'Archival giclée · ships worldwide · from our print partner': 'چاپ آرشیوی ژیکله · ارسال جهانی · از شریک چاپ ما',
      'Copy link': 'کپی پیوند', 'Link copied': 'پیوند کپی شد', 'Hide from site': 'پنهان کردن از سایت',
      'Confirm hide?': 'پنهان شود؟', 'Hiding…': 'در حال پنهان کردن…', 'Hidden from the site': 'از سایت پنهان شد',
      'Could not hide this work': 'پنهان کردن این اثر ممکن نشد',
      'Previous work': 'اثر قبلی', 'Next work': 'اثر بعدی',
      'Buy now': 'خرید فوری', 'Buy now ·': 'خرید فوری ·', 'Confirm purchase ·': 'تأیید خرید ·',
      'Buy on objkt ↗': 'خرید در objkt ↗', 'Bid on transient.xyz ↗': 'شرکت در حراج transient.xyz ↗',
      'Listed on objkt': 'ثبت‌شده در objkt', 'Not listed — make an offer on objkt.com': 'ثبت نشده — در objkt.com پیشنهاد دهید',
      'Not currently listed on transient.xyz': 'در حال حاضر در transient.xyz ثبت نشده',
      '· objkt order book': '· دفتر سفارش objkt', '· transient.xyz': '· transient.xyz',
      'Ethereum checkout on transient.xyz opens on their site — in-wallet order book here is next.': 'پرداخت اتریوم در سایت transient.xyz باز می‌شود — دفتر سفارش درون‌کیف‌پول در مرحله بعد است.',
      'Live auction · reserve ': 'حراج زنده · حداقل ', 'Listed · ': 'ثبت‌شده · ',
      'Connecting wallet…': 'در حال اتصال کیف‌پول…', 'Connect Tezos wallet & buy': 'اتصال کیف‌پول Tezos و خرید',
      'Tezos': 'Tezos', 'Eth': 'Eth', 'Signing…': 'در حال امضا…', 'Wallet connection cancelled': 'اتصال کیف‌پول لغو شد',
      'Wallet bundle missing': 'بسته کیف‌پول موجود نیست', 'Could not load wallet bundle': 'بارگذاری بسته کیف‌پول ممکن نشد',
      'Wallet unavailable': 'کیف‌پول در دسترس نیست', 'Loading…': 'در حال بارگذاری…', 'Loading wallet…': 'در حال بارگذاری کیف‌پول…',
      'Approve the connection in your Tezos wallet…': 'اتصال را در کیف‌پول Tezos تأیید کنید…',
      'Wallet not connected.': 'کیف‌پول متصل نیست.',
      'Confirm the transaction in your wallet…': 'تراکنش را در کیف‌پول خود تأیید کنید…',
      'Ready to buy': 'آماده خرید', 'Click confirm, then approve in your wallet.': 'تأیید را بزنید و سپس در کیف‌پول تأیید کنید.',
      'Purchase submitted ·': 'خرید ارسال شد ·', 'Purchase failed:': 'خرید ناموفق:',
      'No cached image for this work': 'تصویر کش‌شده‌ای برای این اثر نیست', 'Quote failed': 'استعلام قیمت ناموفق بود',
      'Quote unavailable': 'استعلام قیمت در دسترس نیست', 'Calculating…': 'در حال محاسبه…',
      'Size': 'اندازه', 'Paper': 'کاغذ', 'Quantity': 'تعداد', 'Ship to': 'ارسال به', 'Full name': 'نام کامل',
      'Email': 'ایمیل', 'Street address': 'نشانی خیابان', 'Apartment, suite (optional)': 'آپارتمان، واحد (اختیاری)',
      'City': 'شهر', 'State / region': 'استان / منطقه', 'Postal code': 'کد پستی', 'Total': 'جمع', 'Shipping': 'ارسال',
      'Place print order': 'ثبت سفارش چاپ', 'Order placed': 'سفارش ثبت شد', 'Order failed': 'سفارش ناموفق بود',
      'Placing print order…': 'در حال ثبت سفارش چاپ…', 'Print request received': 'درخواست چاپ دریافت شد',
      'Fine-art print': 'چاپ هنری', 'Fine-art print · ': 'چاپ هنری · ',
      'archival giclée · print on demand': 'ژیکله آرشیوی · چاپ بر اساس سفارش',
      'Loading print options…': 'در حال بارگذاری گزینه‌های چاپ…',
      'Could not load print options. Please try again.': 'بارگذاری گزینه‌های چاپ ممکن نشد. دوباره تلاش کنید.',
      'Please fill in name, email, street address, city and postal code.': 'لطفاً نام، ایمیل، نشانی، شهر و کد پستی را وارد کنید.',
      'Highlight': 'برجسته', 'Photos': 'عکس‌ها', 'Video': 'ویدیو', 'Selected words': 'نقل‌قول‌های برگزیده', 'View': 'مشاهده',
      'Highlight photo': 'عکس برجسته',
      'Recognition': 'افتخارات و جوایز',
      'Awards, selections and milestones — tap any entry to open photos, words and links.': 'جوایز، انتخاب‌ها و نقاط عطف — برای دیدن عکس‌ها، نقل‌قول‌ها و پیوندها روی هر مورد بزنید.',
      '← Gallery': '→ گالری', '← Back to the full wall': '→ بازگشت به دیوار کامل',
      'No highlights published yet.': 'هنوز برجسته‌ای منتشر نشده است.',
      'Back to the gallery →': 'بازگشت به گالری →',
      // admin
      'Janisour · Content': 'Janisour · محتوا', 'Organisation': 'سازمان‌دهی', 'Print': 'چاپ', 'Catalogue': 'کاتالوگ',
      'View site ↗': 'مشاهده سایت ↗', 'Identity': 'هویت', 'Kicker / title': 'عنوان کوچک / عنوان', 'Handle': 'نام کاربری',
      'Name (large heading)': 'نام (عنوان بزرگ)', 'Tagline': 'شعار',
      'Paragraphs (blank line between)': 'پاراگراف‌ها (با خط خالی جدا کنید)', 'Contact line (optional)': 'خط تماس (اختیاری)',
      'Footer line': 'خط پانویس', 'Links': 'پیوندها', '+ Add link': '+ افزودن پیوند', 'Save About': 'ذخیره درباره',
      '↑ ↓ reorder · rename in place · untick to hide from the site': '↑ ↓ جابه‌جایی · تغییر نام · برداشتن تیک برای پنهان کردن از سایت',
      'Order': 'ترتیب', 'Display name': 'نام نمایشی', 'Visible': 'نمایش', 'Hidden works': 'آثار پنهان‌شده',
      'Default view': 'نمای پیش‌فرض', 'Platform': 'پلتفرم', 'Collection': 'مجموعه', 'Availability': 'وضعیت فروش',
      'Admin wallets': 'کیف‌پول‌های مدیر', 'Add': 'افزودن',
      'Allowlisted wallets see the Admin link on the wall and can sign in to edit here.': 'کیف‌پول‌های مجاز پیوند مدیریت را روی دیوار می‌بینند و می‌توانند برای ویرایش وارد شوند.',
      'Save organisation': 'ذخیره سازمان‌دهی', 'Awards, highlights & accomplishments': 'جوایز، برجسته‌ها و دستاوردها',
      'Listed on the': 'نمایش در', '/highlights': '/highlights',
      'page and shown as the bright floating block on the gallery wall. Order = display order.': 'و ظاهر شدن به‌صورت بلوک شناور روشن روی دیوار گالری. ترتیب = ترتیب نمایش.',
      'Add highlight': 'افزودن برجسته', 'Save highlights': 'ذخیره برجسته‌ها', 'Print orders': 'سفارش‌های چاپ',
      'Product sheet': 'برگه محصول', 'Recent print requests': 'درخواست‌های اخیر چاپ', 'Rescan sources': 'بازخوانی منابع',
      'Re-scan catalogue': 'بازخوانی کاتالوگ', 'Sources': 'منابع',
      'Title': 'عنوان', 'Date': 'تاریخ', 'Slug (optional — from title)': 'نامک (اختیاری — از عنوان)',
      'Short version (bright floating block on the wall)': 'نسخه کوتاه (بلوک شناور روشن روی دیوار)', 'Description': 'توضیح',
      'Videos': 'ویدیوها', 'Testimonials / quotes / selected comments': 'نقل‌قول‌ها / نظرات برگزیده',
      'Add photo': 'افزودن عکس', 'Add video': 'افزودن ویدیو', 'Add quote': 'افزودن نقل‌قول', 'Add link': 'افزودن پیوند', 'Upload': 'بارگذاری',
      'No photos yet.': 'هنوز عکسی نیست.', 'No videos yet.': 'هنوز ویدیویی نیست.', 'No quotes yet.': 'هنوز نقل‌قولی نیست.',
      'No links yet.': 'هنوز پیوندی نیست.', 'Done editing': 'پایان ویرایش',
      'No highlights yet. Add awards, selections or milestones to feature them on the site.': 'هنوز برجسته‌ای نیست. جوایز، انتخاب‌ها یا نقاط عطف را برای نمایش در سایت اضافه کنید.',
      'Editing:': 'ویرایش:', 'Removed — press Save highlights to apply': 'حذف شد — برای اعمال، ذخیره برجسته‌ها را بزنید',
      'Photo uploaded ✓ — press Save highlights to publish': 'عکس بارگذاری شد ✓ — برای انتشار ذخیره برجسته‌ها را بزنید',
      'Video uploaded ✓ — press Save highlights to publish': 'ویدیو بارگذاری شد ✓ — برای انتشار ذخیره برجسته‌ها را بزنید',
      'Uploading photo…': 'در حال بارگذاری عکس…', 'Uploading video…': 'در حال بارگذاری ویدیو…',
      'Image is too large even after compression.': 'تصویر حتی پس از فشرده‌سازی بیش از حد بزرگ است.',
      'Upload returned no image URL.': 'بارگذاری نشانی تصویر برنگرداند.',
      'Upload returned no video URL.': 'بارگذاری نشانی ویدیو برنگرداند.',
      'Could not read the video file.': 'خواندن فایل ویدیو ممکن نشد.', 'Use an MP4 video.': 'از ویدیوی MP4 استفاده کنید.',
      'Video is larger than 2.6 MB — paste a hosted video URL instead.': 'حجم ویدیو بیش از ۲.۶ مگابایت است — به‌جای آن نشانی ویدیوی میزبانی‌شده را بچسبانید.',
      'Saving…': 'در حال ذخیره…', 'Saved ✓': 'ذخیره شد ✓',
      'Saved ✓ The site uses this on next load.': 'ذخیره شد ✓ سایت از بارگذاری بعدی استفاده می‌کند.',
      'Saved & published to Storyblok ✓ Live on the site within a minute.': 'در Storyblok ذخیره و منتشر شد ✓ ظرف یک دقیقه در سایت نمایش داده می‌شود.',
      'Sign in with an admin wallet to edit.': 'برای ویرایش با کیف‌پول مدیر وارد شوید.',
      'Sign in above to edit the organisation.': 'برای ویرایش سازمان‌دهی در بالا وارد شوید.',
      'Organisation is managed in Storyblok.': 'سازمان‌دهی در Storyblok مدیریت می‌شود.',
      'Open Storyblok editor ↗': 'باز کردن ویرایشگر Storyblok ↗',
      'Sign in above to edit the About story.': 'برای ویرایش داستان درباره در بالا وارد شوید.',
      'About is managed in Storyblok.': 'درباره در Storyblok مدیریت می‌شود.',
      'Sign in above to edit highlights.': 'برای ویرایش برجسته‌ها در بالا وارد شوید.',
      'Highlights are managed in Storyblok.': 'برجسته‌ها در Storyblok مدیریت می‌شوند.',
      'Sign in with an admin wallet to view print orders saved in Storyblok.': 'برای دیدن سفارش‌های چاپ ذخیره‌شده در Storyblok با کیف‌پول مدیر وارد شوید.',
      'Sign in with an admin wallet to view print orders.': 'برای دیدن سفارش‌های چاپ با کیف‌پول مدیر وارد شوید.',
      'Re-scanning sources…': 'در حال بازخوانی منابع…', 'Starting…': 'در حال شروع…', 'Failed:': 'ناموفق:',
      'Connect an admin wallet first.': 'ابتدا کیف‌پول مدیر را متصل کنید.',
      'This wallet is not on the admin allowlist.': 'این کیف‌پول در فهرست مجاز مدیران نیست.',
      'Wallet bundle is missing sign support — reload the page.': 'بسته کیف‌پول از امضا پشتیبانی نمی‌کند — صفحه را دوباره بارگذاری کنید.',
      'Requesting a one-time challenge…': 'در حال درخواست چالش یک‌باره…',
      'Confirm the signature request in your wallet (free — not a transaction)…': 'درخواست امضا را در کیف‌پول تأیید کنید (رایگان — تراکنش نیست)…',
      'Verifying signature…': 'در حال بررسی امضا…', 'Signed in ✓': 'وارد شدید ✓', 'Sign in as': 'ورود به عنوان',
      'Approve the connection in your wallet…': 'اتصال را در کیف‌پول تأیید کنید…',
      'That wallet is not an admin wallet.': 'آن کیف‌پول، کیف‌پول مدیر نیست.',
      'Enter a valid Tezos address.': 'یک نشانی معتبر Tezos وارد کنید.',
      'Move up': 'بالا بردن', 'Move down': 'پایین آوردن', 'Remove highlight': 'حذف برجسته',
      'Show again': 'نمایش دوباره', 'Work shown again': 'اثر دوباره نمایش داده شد',
      'No hidden works. Use “Hide from site” on a work’s detail view to hide it.': 'اثر پنهان‌شده‌ای نیست. از «پنهان کردن از سایت» در نمای جزئیات اثر استفاده کنید.',
      'For sale': 'فروشی', 'Missing images': 'تصاویر ناموجود', 'Provider': 'ارائه‌دهنده', 'Requests logged': 'درخواست‌های ثبت‌شده',
      'Currency': 'ارز', 'Sizes': 'اندازه‌ها', 'Base': 'پایه', 'Papers (add-on)': 'کاغذها (افزودنی)', 'Prodigi SKU': 'کد Prodigi',
      'Reference': 'مرجع', 'Artwork': 'اثر', 'Spec': 'مشخصات', 'Mode': 'حالت', 'When': 'زمان', 'Endpoint': 'نقطه پایانی',
      'Studio requests (lab not connected)': 'درخواست‌های استودیو (آزمایشگاه متصل نیست)', 'Prodigi (live)': 'Prodigi (زنده)',
      'No print requests yet. They appear here when someone completes the print order dialog on the site.': 'هنوز درخواست چاپی نیست. وقتی کسی فرم سفارش چاپ را در سایت کامل کند، اینجا نمایش داده می‌شود.',
      'Source': 'منبع', 'Back to the gallery': 'بازگشت به گالری', 'Language': 'زبان',
      'objkt order book': 'دفتر سفارش objkt', 'Content:': 'محتوا:', 'Local files': 'فایل‌های محلی', 'Source:': 'منبع:',
      'Storyblok editor ↗': 'ویرایشگر Storyblok ↗', 'Sign in': 'ورود', 'Storyblok · inline editing': 'Storyblok · ویرایش درون‌خطی',
      'Edit': 'ویرایش', 'None': 'هیچ', 'Sign out': 'خروج',
      'Caption (optional)': 'توضیح (اختیاری)', 'Paste an image URL or upload →': 'نشانی عکس را بچسبانید یا بارگذاری کنید →',
      'Paste an MP4 URL or upload (under 3 MB) →': 'نشانی MP4 را بچسبانید یا بارگذاری کنید (کمتر از ۳ مگابایت) →',
      'One or two lines — e.g. Selected artist for the 2024 edition.': 'یک یا دو خط — مثلاً هنرمند برگزیده نسخه ۲۰۲۴.',
      'Full story. Blank line between paragraphs.': 'داستان کامل. بین پاراگراف‌ها خط خالی بگذارید.',
      'e.g. NFT NYC — Selected Artist': 'مثلاً NFT NYC — هنرمند برگزیده', 'auto': 'خودکار', '2024 / November 2026': '۲۰۲۴ / نوامبر ۲۰۲۶',
      'Quote / testimonial / selected comment': 'نقل‌قول / نظر / یادداشت برگزیده', 'Attribution (optional)': 'نام گوینده (اختیاری)',
      'Label (e.g. Instagram)': 'برچسب (مثلاً Instagram)', 'Label (e.g. View artwork)': 'برچسب (مثلاً مشاهده اثر)',
      'Hidden': 'پنهان', 'Hidden items': 'موارد پنهان', 'Reason': 'دلیل', '(untitled)': '(بدون عنوان)',
      'Translations (optional)': 'ترجمه‌ها (اختیاری)', 'Translations — leave blank to fall back to English.': 'ترجمه‌ها — خالی بگذارید تا انگلیسی نمایش داده شود.',
      'Photo': 'عکس', 'Quote': 'نقل‌قول', 'Link': 'پیوند', 'Caption': 'توضیح', 'Video caption': 'توضیح ویدیو', 'Photo caption': 'توضیح عکس',
      'Photo captions': 'توضیحات عکس‌ها', 'Video captions': 'توضیحات ویدیوها', 'Quotes': 'نقل‌قول‌ها', 'Link labels': 'برچسب‌های پیوند',
      'Help': 'راهنما', 'How to add highlights': 'نحوهٔ افزودن برجسته',
      'A step-by-step walkthrough of the admin Highlights tab: signing in, adding and editing a highlight, filling in fields, adding translations and saving it to the site.': 'راهنمای گام‌به‌گام برگهٔ برجسته‌ها در بخش مدیریت: ورود، افزودن و ویرایش برجسته، پر کردن فیلدها، افزودن ترجمه‌ها و ذخیره در سایت.',
      'Watch with Farsi audio ↗': 'تماشا با صدای فارسی ↗',
      'Watch original (English audio) ↗': 'تماشای نسخهٔ اصلی (صدای انگلیسی) ↗',
      'Handoff — full control of janisour.com': 'انتقال مالکیت — کنترل کامل janisour.com',
      'Steps for Janis to take over Storyblok, Vercel, GitHub, the Gandi domain and Gandi Webmail — visible to signed-in admins only.': 'مراحل انتقال استوری‌بلاک، ورکل، گیت‌هاب، دامنهٔ گندی و وب‌میل گندی به جانیس — فقط برای مدیران واردشده قابل مشاهده است.',
      'Open in Farsi ↗': 'خواندن به فارسی ↗',
      'Open in English ↗': 'خواندن به انگلیسی ↗',
      'Owned': 'در مالکیت شما', 'Confirming…': 'در حال تأیید…',
      'Burned · 0 owners': 'سوخته · ۰ مالک', 'Hidden manually': 'پنهان‌شده دستی',
      'Auto-hidden works have 0 owners on-chain (burned). Manually hidden works can be restored here or on the Organisation tab.': 'آثار پنهان‌شده خودکار در زنجیره ۰ مالک دارند (سوخته‌اند). آثار پنهان‌شده دستی را می‌توانید اینجا یا در برگه سازمان‌دهی بازگردانید.',
      'No hidden items. Works burned on-chain (0 owners) hide automatically, and “Hide from site” on a work hides it manually.': 'مورد پنهانی نیست. آثار سوخته‌شده در زنجیره (۰ مالک) به‌طور خودکار پنهان می‌شوند و «پنهان کردن از سایت» در صفحه اثر، آن را دستی پنهان می‌کند.',
      'Hidden items are not available.': 'موارد پنهان در دسترس نیست.',
      'Sign in with your admin wallet to view hidden items.': 'برای دیدن موارد پنهان با کیف‌پول مدیر وارد شوید.',
      'archival giclée': 'ژیکله آرشیوی', 'print on demand': 'چاپ بر اساس سفارش', 'matte fine art': 'هنری مات',
      'satin': 'ساتن', 'classic photo': 'عکس کلاسیک', 'Subtotal': 'جمع جزئی',
      'Fine-art prints are produced on demand by our partner lab, shipped rolled in a sturdy tube, worldwide. Allow 5–8 business days for production plus shipping. Orientation (portrait / landscape / square) is matched to the artwork; images are printed full-bleed with a small white border.': 'چاپ‌های هنری بر اساس سفارش در آزمایشگاه شریک ما تولید و به‌صورت لوله‌شده در بسته‌ای محکم به سراسر جهان ارسال می‌شوند. زمان تولید ۵ تا ۸ روز کاری به‌علاوه زمان ارسال است. جهت (عمودی / افقی / مربع) با اثر هماهنگ می‌شود؛ تصاویر با حاشیه کوچک سفید به‌صورت تمام‌قد چاپ می‌شوند.',
      'Sign in with an admin wallet above to view print orders saved in Storyblok.': 'برای دیدن سفارش‌های چاپ ذخیره‌شده در Storyblok، از بالا با کیف‌پول مدیر وارد شوید.',
    },
  };

  const state = { lang: 'en', dir: 'ltr' };
  const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, CODE: 1, PRE: 1 };
  let observer = null, translating = false;

  function safeStorageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function safeStorageSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ignore */ } }

  function detectLang() {
    const params = new URLSearchParams(location.search);
    const q = (params.get('lang') || '').toLowerCase();
    if (LANGS.includes(q)) { safeStorageSet('janis-lang', q); return q; }
    const saved = (safeStorageGet('janis-lang') || '').toLowerCase();
    if (LANGS.includes(saved)) return saved;
    const meta = document.querySelector('meta[name="janis-default-lang"]');
    const server = ((meta && meta.getAttribute('content')) || '').toLowerCase().trim();
    if (server === 'ko' || server === 'fa') return server;
    const langs = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || 'en'];
    for (const l of langs) {
      const p = String(l || '').toLowerCase();
      if (p.startsWith('ko')) return 'ko';
      if (p.startsWith('fa') || p.startsWith('prs') || p.startsWith('pes')) return 'fa';
    }
    let tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { /* ignore */ }
    if (tz === 'Asia/Seoul' || tz === 'Asia/Pyongyang') return 'ko';
    if (tz === 'Asia/Tehran' || tz === 'Asia/Kabul' || tz === 'Asia/Dushanbe') return 'fa';
    for (const l of langs) {
      const reg = String(l || '').split('-')[1] || '';
      if (/^(IR|AF|TJ)$/i.test(reg)) return 'fa';
      if (/^KR$/i.test(reg)) return 'ko';
    }
    return 'en';
  }

  function dictFor(lang) { return T[lang] || null; }

  // dynamic pattern rules ---------------------------------------------------
  const RULES = [
    [/^You are 1 of (\d+) owners$/, (m, l) => l === 'ko' ? `귀하는 ${m[1]}명의 소유자 중 1명입니다` : `شما یکی از ${m[1]} مالک این اثر هستید`],
    [/^(\d+) works$/, (m, l) => l === 'ko' ? `작품 ${m[1]}개` : `${m[1]} اثر`],
    [/^(\d+) work$/, (m, l) => l === 'ko' ? `작품 ${m[1]}개` : `${m[1]} اثر`],
    [/^(\d+) new works?$/, (m, l) => l === 'ko' ? `새 작품 ${m[1]}개` : `${m[1]} اثر تازه`],
    [/^(\d+)\s*\/\s*(\d+) works$/, (m, l) => l === 'ko' ? `작품 ${m[1]} / ${m[2]}` : `${m[1]} / ${m[2]} اثر`],
    [/^(\d+) photos?$/, (m, l) => l === 'ko' ? `사진 ${m[1]}장` : `${m[1]} عکس`],
    [/^(\d+) videos?$/, (m, l) => l === 'ko' ? `영상 ${m[1]}개` : `${m[1]} ویدیو`],
    [/^(\d+) quotes?$/, (m, l) => l === 'ko' ? `인용 ${m[1]}개` : `${m[1]} نقل‌قول`],
    [/^(\d+) editions? available$/, (m, l) => l === 'ko' ? `에디션 ${m[1]}개 판매 중` : `${m[1]} نسخه در دسترس`],
    [/^1 edition$/, (m, l) => l === 'ko' ? '1개 에디션' : '1 نسخه'],
    [/^Show (\d+) more \((\d+) left\)$/, (m, l) => l === 'ko' ? `${m[1]}개 더 보기 (${m[2]}개 남음)` : `نمایش ${m[1]} مورد بیشتر (${m[2]} باقی‌مانده)`],
    [/^Show the (.+) collection$/, (m, l) => l === 'ko' ? `${m[1]} 컬렉션 보기` : `نمایش مجموعه ${m[1]}`],
    [/^View on (.+) ↗$/, (m, l) => l === 'ko' ? `${m[1]}에서 보기 ↗` : `مشاهده در ${m[1]} ↗`],
    [/^Original media · (.+) ↗$/, (m, l) => l === 'ko' ? `원본 미디어 · ${m[1]} ↗` : `رسانه اصلی · ${m[1]} ↗`],
    [/^(.+) · Highlight$/, (m, l) => m[1] + ' · ' + (l === 'ko' ? '하이라이트' : 'برجسته')],
    [/^Highlight · (.+)$/, (m, l) => (l === 'ko' ? '하이라이트' : 'برجسته') + ' · ' + m[1]],
    [/^Purchase failed: (.+)$/, (m, l) => l === 'ko' ? `구매 실패: ${m[1]}` : `خرید ناموفق: ${m[1]}`],
    [/^Purchase submitted · (.+)$/, (m, l) => l === 'ko' ? `구매 제출됨 · ${m[1]}` : `خرید ارسال شد · ${m[1]}`],
    [/^Copy failed — (.+)$/, (m, l) => l === 'ko' ? `복사 실패 — ${m[1]}` : `کپی ناموفق — ${m[1]}`],
    [/^Sign in as (.+)$/, (m, l) => l === 'ko' ? `${m[1]}로 로그인` : `ورود به عنوان ${m[1]}`],
    [/^Editing: (.+)$/, (m, l) => l === 'ko' ? `편집: ${m[1]}` : `ویرایش: ${m[1]}`],
    [/^Saved ✓ (\d+) highlights? — live on the Highlights page and wall$/, (m, l) => l === 'ko' ? `저장됨 ✓ 하이라이트 ${m[1]}개 — 하이라이트 페이지와 월에 게시됨` : `ذخیره شد ✓ ${m[1]} برجسته — در صفحه برجسته‌ها و دیوار منتشر شد`],
    [/^✓ (\d+) highlights?$/, (m, l) => l === 'ko' ? `✓ 하이라이트 ${m[1]}개` : `✓ ${m[1]} برجسته`],
    [/^Done ✓ finished (.+) UTC$/, (m, l) => l === 'ko' ? `완료 ✓ ${m[1]} UTC 종료` : `انجام شد ✓ پایان ${m[1]} UTC`],
    [/^Re-scanning sources… started (.+) UTC$/, (m, l) => l === 'ko' ? `소스 다시 스캔 중… ${m[1]} UTC 시작` : `در حال بازخوانی منابع… شروع ${m[1]} UTC`],
    [/^Failed: (.+)$/, (m, l) => l === 'ko' ? `실패: ${m[1]}` : `ناموفق: ${m[1]}`],
    [/^· updated (.+) UTC$/, (m, l) => l === 'ko' ? `· 업데이트 ${m[1]} UTC` : `· به‌روزرسانی ${m[1]} UTC`],
    [/^Storyblok · space (.+)$/, (m, l) => l === 'ko' ? `Storyblok · 스페이스 ${m[1]}` : `Storyblok · فضای ${m[1]}`],
    [/^Shipping: (.*)$/, (m, l) => l === 'ko' ? `배송비: ${m[1]}` : `ارسال: ${m[1]}`],
    [/^Shipping · (.+)$/, (m, l) => l === 'ko' ? `배송 · ${m[1]}` : `ارسال · ${m[1]}`],
    [/^(.+) \(\+\$(\d+)\)$/, (m, l) => translateString(m[1], l) + (l === 'ko' ? ` (+$${m[2]})` : ` (+$${m[2]})`)],
    [/^Catalogue built (.+) · print provider: (.+) · Storyblok: (.+)\.$/, (m, l) => l === 'ko' ? `카탈로그 생성 ${m[1]} · 프린트 제공자: ${m[2]} · Storyblok: ${m[3]}.` : `ساخت کاتالوگ ${m[1]} · ارائه‌دهنده چاپ: ${m[2]} · Storyblok: ${m[3]}.`],
    [/^(\d+) hidden · (\d+) burned \(0 owners\)(?: · (\d+) manually hidden)?(?: · (\d+) also on manual hide list)?(?: · (\d+) hidden collections)?$/, (m, l) => {
      if (l === 'ko') return `${m[1]}개 숨김 · 소각(소유자 0명) ${m[2]}개` + (m[3] ? ` · 수동 숨김 ${m[3]}개` : '') + (m[4] ? ` · 수동 숨김 목록에도 ${m[4]}개` : '') + (m[5] ? ` · 숨긴 컬렉션 ${m[5]}개` : '');
      return `${m[1]} پنهان · ${m[2]} سوخته (۰ مالک)` + (m[3] ? ` · ${m[3]} پنهان‌شده دستی` : '') + (m[4] ? ` · ${m[4]} در فهرست پنهان دستی هم هست` : '') + (m[5] ? ` · ${m[5]} مجموعه پنهان` : '');
    }],
  ];

  function translateString(str, lang) {
    if (!lang || lang === 'en' || !str) return str;
    const d = dictFor(lang);
    if (!d) return str;
    if (Object.prototype.hasOwnProperty.call(d, str)) return d[str];
    if (str.startsWith('← ') && Object.prototype.hasOwnProperty.call(d, str.slice(2))) {
      // handled by the "← Gallery" style entries when present
    }
    // composite strings such as "431 works · Myself · objkt.com" or "3 photos · 1 video"
    if (str.indexOf(' · ') >= 0) {
      const parts = str.split(' · ');
      let changed = false;
      const mapped = parts.map((p) => {
        const core = p.trim();
        const t = translateString(core, lang);
        if (t !== core) changed = true;
        return p.replace(core, t);
      });
      if (changed) return mapped.join(' · ');
    }
    for (const [re, fn] of RULES) {
      if (!fn) continue;
      const m = str.match(re);
      if (m) {
        const out = fn(m, lang);
        if (out != null && out !== str) return out;
      }
    }
    return str;
  }

  function localizeHighlight(h) {
    if (!h || typeof h !== 'object') return h;
    const lang = state.lang;
    const trs = h.translations;
    if (!lang || lang === 'en' || !trs || typeof trs !== 'object') return h;
    const tr = trs[lang];
    if (!tr || typeof tr !== 'object') return h;
    const out = Object.assign({}, h);
    ['title', 'date', 'short', 'description'].forEach((f) => {
      if (tr[f]) out[f] = tr[f];
    });
    out.photos = (h.photos || []).map((p, i) => {
      const tp = Array.isArray(tr.photos) ? tr.photos[i] : null;
      const cap = tp && tp.caption ? tp.caption : ((p && p.caption) || '');
      return Object.assign({}, p, { caption: cap });
    });
    out.videos = (h.videos || []).map((v, i) => {
      const tv = Array.isArray(tr.videos) ? tr.videos[i] : null;
      const cap = tv && tv.caption ? tv.caption : ((v && v.caption) || '');
      return Object.assign({}, v, { caption: cap });
    });
    out.quotes = (h.quotes || []).map((q, i) => {
      const tq = Array.isArray(tr.quotes) ? tr.quotes[i] : null;
      return Object.assign({}, q, {
        text: (tq && tq.text) ? tq.text : (q && q.text) || '',
        attribution: (tq && tq.attribution) ? tq.attribution : (q && q.attribution) || '',
      });
    });
    out.links = (h.links || []).map((l, i) => {
      const tl = Array.isArray(tr.links) ? tr.links[i] : null;
      return Object.assign({}, l, {
        label: (tl && tl.label) ? tl.label : (l && l.label) || (l && l.url) || '',
      });
    });
    return out;
  }

  function t(key, vars) {
    const lang = state.lang;
    let out = key;
    if (lang !== 'en') {
      const d = dictFor(lang);
      if (d && Object.prototype.hasOwnProperty.call(d, key)) out = d[key];
      else out = translateString(key, lang);
    }
    if (vars) {
      for (const k of Object.keys(vars)) {
        out = out.split('{' + k + '}').join(String(vars[k]));
      }
    }
    return out;
  }

  function shouldSkip(el) {
    let cur = el;
    while (cur && cur !== document.body && cur.nodeType === 1) {
      if (SKIP_TAGS[cur.tagName]) return true;
      if (cur.hasAttribute && cur.hasAttribute('data-no-i18n')) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function translateTextNode(node) {
    if (!node || !node.nodeValue || state.lang === 'en') return;
    const raw = node.nodeValue;
    if (!/[A-Za-z]/.test(raw)) return;
    const m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/);
    if (!m) return;
    const core = m[2];
    if (!core) return;
    const out = translateString(core, state.lang);
    if (out && out !== core) node.nodeValue = m[1] + out + m[3];
  }

  function translateElementAttrs(el) {
    if (!el || el.nodeType !== 1 || state.lang === 'en') return;
    for (const attr of ['placeholder', 'title', 'aria-label']) {
      const val = el.getAttribute && el.getAttribute(attr);
      if (!val || !/[A-Za-z]/.test(val)) continue;
      const out = translateString(val, state.lang);
      if (out && out !== val) el.setAttribute(attr, out);
    }
  }

  function walk(root) {
    if (!root || state.lang === 'en') return;
    if (root.nodeType === 3) {
      if (!shouldSkip(root.parentNode)) translateTextNode(root);
      return;
    }
    if (root.nodeType !== 1) {
      if (root.nodeType === 11) { // fragment
        for (let c = root.firstChild; c; c = c.nextSibling) walk(c);
      }
      return;
    }
    if (shouldSkip(root)) return;
    translateElementAttrs(root);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    let n;
    while ((n = walker.nextNode())) {
      if (!shouldSkip(n.parentNode)) translateTextNode(n);
    }
    const els = root.querySelectorAll ? root.querySelectorAll('[placeholder],[title],[aria-label]') : [];
    els.forEach((e) => { if (!shouldSkip(e)) translateElementAttrs(e); });
  }

  function applyAll() {
    if (state.lang === 'en' || translating) return;
    translating = true;
    try { if (document.body) walk(document.body); } finally { translating = false; }
  }

  function startObserver() {
    if (state.lang === 'en' || observer || !MutationObserver || !document.body) return;
    observer = new MutationObserver((muts) => {
      if (translating || state.lang === 'en') return;
      translating = true;
      try {
        for (const m of muts) {
          if (m.type === 'characterData') {
            if (m.target.nodeType === 3 && !shouldSkip(m.target.parentNode)) translateTextNode(m.target);
          } else if (m.type === 'attributes') {
            if (m.target && !shouldSkip(m.target)) translateElementAttrs(m.target);
          } else {
            for (const n of m.addedNodes) walk(n);
          }
        }
      } finally { translating = false; }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label'] });
  }

  function updateLangButtons() {
    document.querySelectorAll('#btn-lang').forEach((b) => {
      const meta = META[state.lang] || META.en;
      b.textContent = meta.label;
      b.title = 'Language / 언어 / زبان — ' + meta.name;
      b.setAttribute('aria-label', 'Language: ' + meta.name);
    });
  }

  function applyDocumentLang() {
    document.documentElement.lang = state.lang;
    document.documentElement.dir = (META[state.lang] || META.en).dir;
  }

  function setLang(lang, opts) {
    if (!LANGS.includes(lang)) lang = 'en';
    safeStorageSet('janis-lang', lang);
    if (opts && opts.reload) { location.reload(); return; }
    state.lang = lang;
    applyDocumentLang();
    updateLangButtons();
    applyAll();
  }

  function cycleLang() {
    const i = LANGS.indexOf(state.lang);
    const next = LANGS[(i + 1) % LANGS.length];
    safeStorageSet('janis-lang', next);
    try {
      const u = new URL(location.href);
      u.searchParams.delete('lang');
      history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
    } catch (e) { /* ignore */ }
    location.reload();
  }

  function init() {
    state.lang = detectLang();
    state.dir = (META[state.lang] || META.en).dir;
    applyDocumentLang();
    updateLangButtons();
    document.addEventListener('click', (e) => {
      const b = e.target && e.target.closest && e.target.closest('#btn-lang');
      if (b) { e.preventDefault(); cycleLang(); }
    });
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', () => { applyAll(); startObserver(); updateLangButtons(); });
    } else {
      applyAll(); startObserver(); updateLangButtons();
    }
    // language buttons might be added later
    setInterval(updateLangButtons, 1500);
  }

  window.I18N = { get lang() { return state.lang; }, get dir() { return state.dir; }, LANGS, META, t, translate: translateString, localizeHighlight, setLang, cycleLang, detectLang, applyAll };
  init();
})();
