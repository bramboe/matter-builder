// Recipe versions stay on this installation, including after a restore.
async function recipeHistory(slug) {
  $$('details.more').forEach(d => d.open = false);
  try {
    const data = await api(`api/specs/${slug}/history`);
    if (data.error) throw new Error(data.error);
    if (!data.versions.length) return toast(t('noHistory'));
    const dialog = $('#historyDlg'), list = $('#versions'), restore = $('#restoreVersion');
    list.replaceChildren(...data.versions.map((v, i) => new Option(`${i + 1} · ${date(v.time)}`, i)));
    list.onchange = () => {
      const version = data.versions[list.value];
      $('#versionDiff').textContent = version.diff || t('unchanged');
      $('#versionText').textContent = version.text;
      restore.disabled = !version.diff;
    };
    list.onchange();
    restore.onclick = async () => {
      const version = data.versions[list.value];
      if (!await confirmAction(t('restore'), t('restoreHelp', date(version.time)), t('restore'))) return;
      restore.disabled = true;
      try {
        const saved = await api('api/specs', {slug, text: version.text, expected: data.current});
        if (saved.error) throw new Error(saved.error);
        dialog.close();
        invalidateSpecs();
        await loadSpecs();
        toast(t('specSaved'));
      } catch (e) { $('#historyError').textContent = e.message; }
      finally { restore.disabled = false; }
    };
    $('#historyError').textContent = '';
    $('#versionText').parentElement.open = false;
    dialog.showModal();
  } catch (e) { toast(e.message); }
}

async function replacement(slug) {
  if (await actionDialog(t('replaceBoard'), t('replaceIntro'), t('next'), null, t('replaceSteps'))) {
    await useConfig(slug, true);
  }
}

// Treat descriptions from GitHub as plain text, separate from signed firmware.
async function releaseChanges(files) {
  const builds = new Set((state.builds || []).map(build => build.file));
  const sources = new Set(), descriptions = [];
  for (const file of new Set(files)) {
    const source = state.releases.find(r => r.file === file)?.source;
    if (builds.has(file) || !source) descriptions.push(`${file} · ${t('localBuild')}`);
    else sources.add(source);
  }
  if (sources.size) {
    const notes = await api('api/release-notes').catch(() => ({}));
    for (const repo of sources) descriptions.push(`${repo}\n${notes[repo] || t('noNotes')}`);
  }
  return descriptions.join('\n\n') || t('noNotes');
}

// Poll only the active device and wait for each response before polling again.
let liveSession = null;
function stopLive() {
  clearTimeout(liveSession?.timer);
  liveSession = null;
  $('#liveMode').checked = false;
  $('#liveStatus').textContent = '';
}
function startLive(id) {
  stopLive();
  const session = liveSession = {id};
  $('#liveMode').checked = true;
  async function poll() {
    if (session !== liveSession) return;
    if (openId !== id || $('#liveMode').closest('[hidden]')) return stopLive();
    if (!document.hidden) {
      try {
        const status = await api(`api/proxy/${id}/status`);
        if (session !== liveSession || openId !== id) return;
        if (!status.ok || status.stale || !status.io) throw new Error(status.error || t('notReachable'));
        statuses[id] = status;
        renderDevicePanel();
        $('#liveStatus').textContent = new Date().toLocaleTimeString();
      } catch (e) {
        if (session !== liveSession) return;
        stopLive();
        devEditor.liveKey = null;
        devEditor.setLive(null, null);
        $('#liveStatus').textContent = e.message;
        return;
      }
    }
    session.timer = setTimeout(poll, 2000);
  }
  poll();
}
$('#liveMode').onchange = e => e.target.checked ? startLive(openId) : stopLive();
