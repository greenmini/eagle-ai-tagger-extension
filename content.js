(() => {
  const images = [...document.images]
    .filter(img => img.currentSrc || img.src)
    .map((img, index) => ({
      id: index,
      src: img.currentSrc || img.src,
      alt: img.alt || "",
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height
    }))
    .filter(img => img.width >= 160 && img.height >= 120)
    .sort((a, b) => (b.width * b.height) - (a.width * a.height))
    .slice(0, 80);

  return {
    images,
    pageUrl: location.href,
    pageTitle: document.title
  };
})();
