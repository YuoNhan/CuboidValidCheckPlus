'use strict';

(function () {
  try {
    var rawTab = localStorage.getItem('cvc_active_tab');
    var tab = rawTab === 'old' ? 'old' : (rawTab === 'storage' ? 'storage' : 'modern');
    var theme = localStorage.getItem('cvc_theme') || 'dark';
    document.documentElement.dataset.activeTab = tab;
    document.documentElement.dataset.theme = tab === 'old' ? 'light' : (theme === 'light' ? 'light' : 'dark');
  } catch (e) {
    document.documentElement.dataset.activeTab = 'modern';
    document.documentElement.dataset.theme = 'dark';
  }
})();
