/* old map links (/#facility=…) now live on map.html */
if (/^#facility=/.test(location.hash)) location.replace('/map.html' + location.hash);
