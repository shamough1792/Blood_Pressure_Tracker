const importOption = document.querySelector('input[value="import"]');
const selectBackupButton = document.querySelector('#selectBackup');
const fileName = document.querySelector('#fileName');
const errorMessage = document.querySelector('#error');
const statusMessage = document.querySelector('#status');
const importSummary = document.querySelector('#importSummary');
const finishButton = document.querySelector('#finish');
const allowImport = new URLSearchParams(window.location.search).get('allowImport') !== 'false';
let selectedBackupName = '';
let previewReady = false;

if (!allowImport) document.querySelector('#dataSource').hidden = true;

function updateSourceControls() {
    const importing = importOption.checked;
    selectBackupButton.hidden = !importing;
    fileName.hidden = !importing;
}

document.querySelectorAll('input[name="dataSource"]').forEach(input => input.addEventListener('change', () => {
    previewReady = false;
    importSummary.hidden = true;
    finishButton.textContent = '完成設定並啟動';
    updateSourceControls();
}));
selectBackupButton.addEventListener('click', async () => {
    try {
        selectedBackupName = await window.firstRunSetup.selectBackup() || '';
        fileName.textContent = selectedBackupName || '尚未選擇備份檔';
        previewReady = false;
        importSummary.hidden = true;
        finishButton.textContent = '完成設定並啟動';
    } catch {
        errorMessage.textContent = '無法開啟檔案選擇視窗，請重新啟動程式。';
    }
});
window.firstRunSetup.onStatus(message => {
    statusMessage.textContent = message;
    statusMessage.hidden = false;
});
document.querySelector('#finish').addEventListener('click', async event => {
    errorMessage.textContent = '';
    statusMessage.textContent = '正在提交設定…';
    statusMessage.hidden = false;
    finishButton.disabled = true;
    finishButton.textContent = importOption.checked && previewReady ? '正在匯入並核對…' : '處理中，請稍候…';
    let result;
    try {
        result = await window.firstRunSetup.complete({
            password: document.querySelector('#password').value,
            confirmPassword: document.querySelector('#confirmPassword').value,
            importBackup: importOption.checked,
            confirmImport: previewReady
        });
    } catch {
        result = { error: '設定無法完成，請重試。' };
    }
    finishButton.disabled = false;
    if (result.error) {
        finishButton.textContent = previewReady ? '確認匯入並啟動' : '完成設定並啟動';
        statusMessage.hidden = true;
        errorMessage.textContent = result.error;
        errorMessage.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    if (result.preview) {
        previewReady = true;
        finishButton.textContent = '確認匯入並啟動';
        statusMessage.textContent = '請核對下方備份摘要；確認後再次按下按鈕開始匯入。';
        statusMessage.hidden = false;
        const title = document.createElement('h2');
        title.textContent = `備份摘要：${result.preview.source}`;
        const description = document.createElement('p');
        description.textContent = '此處只顯示筆數、ID 與時間範圍，不會顯示量測內容。';
        const tableElement = document.createElement('table');
        const head = document.createElement('thead');
        const headRow = document.createElement('tr');
        for (const label of ['資料表', '筆數', 'ID 範圍', '時間範圍']) {
            const cell = document.createElement('th');
            cell.textContent = label;
            headRow.append(cell);
        }
        head.append(headRow);
        const body = document.createElement('tbody');
        for (const [name, summary] of Object.entries(result.preview.tables)) {
            const row = document.createElement('tr');
            const idRange = summary.minId == null ? '—' : `${summary.minId}–${summary.maxId}`;
            const timeRange = summary.minTime == null ? '—' : `${summary.minTime} 至 ${summary.maxTime}`;
            for (const value of [name, summary.rows, idRange, timeRange]) {
                const cell = document.createElement('td');
                cell.textContent = String(value);
                row.append(cell);
            }
            body.append(row);
        }
        tableElement.append(head, body);
        importSummary.replaceChildren(title, description, tableElement);
        importSummary.hidden = false;
        importSummary.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
    }
    statusMessage.textContent = '設定完成，正在開啟主畫面…';
    window.close();
});

updateSourceControls();
