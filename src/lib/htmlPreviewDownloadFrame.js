(function installHtmlPreviewDownload(send) {
  const download = (anchor) => {
    if (!anchor || !anchor.hasAttribute('download') || !/^(blob:|data:)/i.test(anchor.href)) return false;
    const fileName = anchor.download || 'download';
    fetch(anchor.href).then((response) => response.blob()).then((blob) => {
      const reader = new FileReader();
      reader.onload = () => send(fileName, reader.result);
      reader.onerror = () => console.error('HTML preview download:', reader.error);
      reader.readAsDataURL(blob);
    }).catch((error) => console.error('HTML preview download:', error));
    return true;
  };
  const originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function() {
    if (!this.isConnected && download(this)) return;
    return originalClick.call(this);
  };
  document.addEventListener('click', (event) => {
    const anchor = event.target?.closest?.('a[download]');
    if (!event.defaultPrevented && download(anchor)) event.preventDefault();
  }, true);
})
