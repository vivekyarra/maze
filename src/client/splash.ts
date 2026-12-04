import { requestExpandedMode } from '@devvit/web/client';

document.getElementById('enter')?.addEventListener('click', (e) => requestExpandedMode(e, 'game'));
