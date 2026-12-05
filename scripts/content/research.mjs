// Methods and references page (/research.html, /en/research.html, /de/research.html) and the counts on the home page.
// Every reference was checked against Crossref or arXiv on 11 Oct 2026. `peer`: published after peer review
// (journal, conference, workshop); preprints are listed but not counted. `used`: what the method does in SplitSTL.

export const REFS = [
  // Reconstruction from images
  { id: 'trellis2', sec: 'recon', peer: false, authors: 'J. Xiang, X. Chen, S. Xu, R. Wang, Z. Lv, Y. Deng, H. Zhu, Y. Dong, H. Zhao, N. J. Yuan, J. Yang', title: 'Native and Compact Structured Latents for 3D Generation (TRELLIS.2)', venue: 'arXiv preprint 2512.14692', year: 2025, url: 'https://arxiv.org/abs/2512.14692', code: 'https://github.com/microsoft/TRELLIS.2', licence: 'MIT', tool: 'image3d' },
  { id: 'trellis', sec: 'recon', peer: true, authors: 'J. Xiang, Z. Lv, S. Xu, Y. Deng, R. Wang, B. Zhang, D. Chen, X. Tong, J. Yang', title: 'Structured 3D Latents for Scalable and Versatile 3D Generation', venue: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR), highlight', year: 2025, url: 'https://arxiv.org/abs/2412.01506', code: 'https://github.com/microsoft/TRELLIS', licence: 'MIT', tool: 'image3d' },
  { id: 'dinov3', sec: 'recon', peer: false, authors: 'O. Siméoni, H. V. Vo, M. Seitzer, F. Baldassarre, M. Oquab, et al.', title: 'DINOv3', venue: 'arXiv preprint 2508.10104', year: 2025, url: 'https://arxiv.org/abs/2508.10104', code: 'https://github.com/facebookresearch/dinov3', licence: 'DINOv3 License (commercial use with conditions)', tool: 'image3d' },
  { id: 'u2net', sec: 'recon', peer: true, authors: 'X. Qin, Z. Zhang, C. Huang, M. Dehghan, O. R. Zaiane, M. Jagersand', title: 'U²-Net: Going deeper with nested U-structure for salient object detection', venue: 'Pattern Recognition 106, 107404', year: 2020, url: 'https://doi.org/10.1016/j.patcog.2020.107404', code: 'https://github.com/xuebinqin/U-2-Net', licence: 'Apache 2.0 (rembg: MIT)', tool: 'image3d' },
  { id: 'sdxl', sec: 'recon', peer: true, authors: 'D. Podell, Z. English, K. Lacey, A. Blattmann, T. Dockhorn, J. Müller, J. Penna, R. Rombach', title: 'SDXL: Improving Latent Diffusion Models for High-Resolution Image Synthesis', venue: 'International Conference on Learning Representations (ICLR)', year: 2024, url: 'https://arxiv.org/abs/2307.01952', code: 'https://github.com/Stability-AI/generative-models', licence: 'CreativeML OpenRAIL++-M', tool: 'text3d' },
  { id: 'zimage', sec: 'recon', peer: false, authors: 'Z-Image Team, H. Cai, S. Cao, R. Du, P. Gao, et al.', title: 'Z-Image: An Efficient Image Generation Foundation Model with Single-Stream Diffusion Transformer', venue: 'arXiv preprint 2511.22699', year: 2025, url: 'https://arxiv.org/abs/2511.22699', code: 'https://github.com/Tongyi-MAI/Z-Image', licence: 'Apache 2.0', tool: 'text3d' },
  { id: 'birefnet', sec: 'recon', peer: true, authors: 'P. Zheng, D. Gao, D.-P. Fan, L. Liu, J. Laaksonen, W. Ouyang, N. Sebe', title: 'Bilateral Reference for High-Resolution Dichotomous Image Segmentation', venue: 'CAAI Artificial Intelligence Research, 9150038', year: 2024, url: 'https://doi.org/10.26599/AIR.2024.9150038', code: 'https://github.com/ZhengPeng7/BiRefNet', licence: 'MIT', tool: 'image3d' },
  // Depth, reliefs, images
  { id: 'dav2', sec: 'relief', peer: true, authors: 'L. Yang, B. Kang, Z. Huang, Z. Zhao, X. Xu, J. Feng, H. Zhao', title: 'Depth Anything V2', venue: 'Advances in Neural Information Processing Systems (NeurIPS)', year: 2024, url: 'https://arxiv.org/abs/2406.09414', code: 'https://github.com/DepthAnything/Depth-Anything-V2', licence: 'Apache 2.0 (Small model)', tool: 'relief' },
  { id: 'da3', sec: 'relief', peer: false, authors: 'H. Lin, S. Chen, J. Liew, D. Y. Chen, Z. Li, G. Shi, J. Feng, B. Kang', title: 'Depth Anything 3: Recovering the Visual Space from Any Views', venue: 'arXiv preprint 2511.10647', year: 2025, url: 'https://arxiv.org/abs/2511.10647', code: 'https://github.com/ByteDance-Seed/Depth-Anything-3', licence: 'Apache 2.0 (Base model)', tool: 'relief' },
  { id: 'tactile', sec: 'relief', peer: true, authors: 'A. Reichinger, M. Maierhofer, W. Purgathofer', title: 'High-quality tactile paintings', venue: 'ACM Journal on Computing and Cultural Heritage 4(2), 5', year: 2011, url: 'https://doi.org/10.1145/2037820.2037822', code: null, licence: null, tool: 'relief' },
  { id: 'esrgan', sec: 'relief', peer: true, authors: 'X. Wang, L. Xie, C. Dong, Y. Shan', title: 'Real-ESRGAN: Training Real-World Blind Super-Resolution with Pure Synthetic Data', venue: 'IEEE/CVF International Conference on Computer Vision Workshops (ICCVW)', year: 2021, url: 'https://arxiv.org/abs/2107.10833', code: 'https://github.com/xinntao/Real-ESRGAN', licence: 'BSD-3-Clause', tool: 'lithophane' },
  // Geometry processing
  { id: 'nooruddin', sec: 'geometry', peer: true, authors: 'F. S. Nooruddin, G. Turk', title: 'Simplification and repair of polygonal models using volumetric techniques', venue: 'IEEE Transactions on Visualization and Computer Graphics 9(2), 191–205', year: 2003, url: 'https://doi.org/10.1109/TVCG.2003.1196006', code: null, licence: null, tool: 'repair' },
  { id: 'rivara', sec: 'geometry', peer: true, authors: 'M.-C. Rivara', title: 'Algorithms for refining triangular grids suitable for adaptive and multigrid techniques', venue: 'International Journal for Numerical Methods in Engineering 20(4), 745–756', year: 1984, url: 'https://doi.org/10.1002/nme.1620200412', code: null, licence: null, tool: 'texture' },
  { id: 'worley', sec: 'geometry', peer: true, authors: 'S. Worley', title: 'A cellular texture basis function', venue: 'Proceedings of SIGGRAPH ’96, 291–294', year: 1996, url: 'https://doi.org/10.1145/237170.237267', code: null, licence: null, tool: 'texture' },
  { id: 'otsu', sec: 'geometry', peer: true, authors: 'N. Otsu', title: 'A Threshold Selection Method from Gray-Level Histograms', venue: 'IEEE Transactions on Systems, Man, and Cybernetics 9(1), 62–66', year: 1979, url: 'https://doi.org/10.1109/TSMC.1979.4310076', code: null, licence: null, tool: 'gridfinity' },
  { id: 'douglas-peucker', sec: 'geometry', peer: true, authors: 'D. H. Douglas, T. K. Peucker', title: 'Algorithms for the reduction of the number of points required to represent a digitized line or its caricature', venue: 'Cartographica 10(2), 112–122', year: 1973, url: 'https://doi.org/10.3138/FM57-6770-U75U-7727', code: null, licence: null, tool: 'gridfinity' },
  { id: 'gwn', sec: 'geometry', peer: true, authors: 'A. Jacobson, L. Kavan, O. Sorkine-Hornung', title: 'Robust inside-outside segmentation using generalized winding numbers', venue: 'ACM Transactions on Graphics 32(4) (SIGGRAPH)', year: 2013, url: 'https://doi.org/10.1145/2461912.2461916', code: null, licence: null, tool: 'repair' },
  { id: 'fastwn', sec: 'geometry', peer: true, authors: 'G. Barill, N. G. Dickson, R. Schmidt, D. I. W. Levin, A. Jacobson', title: 'Fast winding numbers for soups and clouds', venue: 'ACM Transactions on Graphics 37(4) (SIGGRAPH)', year: 2018, url: 'https://doi.org/10.1145/3197517.3201337', code: null, licence: null, tool: 'repair' },
  { id: 'mc', sec: 'geometry', peer: true, authors: 'W. E. Lorensen, H. E. Cline', title: 'Marching cubes: A high resolution 3D surface construction algorithm', venue: 'ACM SIGGRAPH Computer Graphics 21(4), 163–169', year: 1987, url: 'https://doi.org/10.1145/37402.37422', code: 'https://github.com/scikit-image/scikit-image', licence: 'BSD-3-Clause', tool: 'repair' },
  { id: 'qem', sec: 'geometry', peer: true, authors: 'M. Garland, P. S. Heckbert', title: 'Surface simplification using quadric error metrics', venue: 'Proceedings of SIGGRAPH ’97, 209–216', year: 1997, url: 'https://doi.org/10.1145/258734.258849', code: 'https://github.com/cnr-isti-vclab/PyMeshLab', licence: 'GPL-3.0 (server only)', tool: 'repair' },
  // Fabrication and heritage
  { id: 'chopper', sec: 'fab', peer: true, authors: 'L. Luo, I. Baran, S. Rusinkiewicz, W. Matusik', title: 'Chopper: Partitioning models into 3D-printable parts', venue: 'ACM Transactions on Graphics 31(6), 129 (SIGGRAPH Asia)', year: 2012, url: 'https://doi.org/10.1145/2366145.2366148', code: null, licence: null, tool: 'split' },
  { id: 'survey', sec: 'fab', peer: true, authors: 'R. Scopigno, P. Cignoni, N. Pietroni, M. Callieri, M. Dellepiane', title: 'Digital Fabrication Techniques for Cultural Heritage: A Survey', venue: 'Computer Graphics Forum 36(1), 6–21', year: 2017, url: 'https://doi.org/10.1111/cgf.12781', code: null, licence: null, tool: 'split' },
  { id: 'neumuller', sec: 'fab', peer: true, authors: 'M. Neumüller, A. Reichinger, F. Rist, C. Kern', title: '3D Printing for Cultural Heritage: Preservation, Accessibility, Research and Education', venue: '3D Research Challenges in Cultural Heritage, LNCS 8355, 119–134, Springer', year: 2014, url: 'https://doi.org/10.1007/978-3-662-44630-0_9', code: null, licence: null, tool: 'split' },
  { id: 'meshroom', sec: 'fab', peer: true, authors: 'C. Griwodz, S. Gasparini, L. Calvet, P. Gurdjos, F. Castan, B. Maujean, G. De Lillo, Y. Lanthony', title: 'AliceVision Meshroom: An open-source 3D reconstruction pipeline', venue: 'Proceedings of the 12th ACM Multimedia Systems Conference (MMSys), 241–247', year: 2021, url: 'https://doi.org/10.1145/3458305.3478443', code: 'https://github.com/alicevision/Meshroom', licence: 'MPL 2.0', tool: null },
  { id: 'visualhull', sec: 'fab', peer: true, authors: 'A. Laurentini', title: 'The visual hull concept for silhouette-based image understanding', venue: 'IEEE Transactions on Pattern Analysis and Machine Intelligence 16(2), 150–162', year: 1994, url: 'https://doi.org/10.1109/34.273735', code: null, licence: null, tool: 'scan' },
];

/** Open-source software that runs in SplitSTL without a paper of its own. */
export const SOFTWARE = [
  { name: 'Manifold', what: 'boolean operations, cuts, connectors', url: 'https://github.com/elalish/manifold', licence: 'Apache 2.0' },
  { name: 'three.js', what: 'viewers and renders', url: 'https://github.com/mrdoob/three.js', licence: 'MIT' },
  { name: 'transformers.js', what: 'Depth Anything V2 in the browser', url: 'https://github.com/huggingface/transformers.js', licence: 'Apache 2.0' },
  { name: 'trimesh', what: 'mesh I/O and analysis', url: 'https://github.com/mikedh/trimesh', licence: 'MIT' },
  { name: 'scikit-image, SciPy, NumPy', what: 'volumes, distance fields, marching cubes', url: 'https://github.com/scikit-image/scikit-image', licence: 'BSD-3-Clause' },
  { name: 'build123d / OpenCascade', what: 'parametric mounts and parts (STEP)', url: 'https://github.com/gumyr/build123d', licence: 'Apache 2.0 / LGPL-2.1' },
  { name: 'Kiri:Moto (grid-apps)', what: 'slicing for time and cost', url: 'https://github.com/GridSpace/grid-apps', licence: 'MIT' },
  { name: 'VTracer', what: 'logo and drawing vectorisation', url: 'https://github.com/visioncortex/vtracer', licence: 'MIT / Apache 2.0' },
  { name: 'rembg', what: 'background removal (U²-Net)', url: 'https://github.com/danielgatis/rembg', licence: 'MIT' },
];

export const PEER_COUNT = REFS.filter((r) => r.peer).length;

const SEC_IDS = ['recon', 'relief', 'geometry', 'fab'];
export { SEC_IDS };

export const RESEARCH = {
  en: {
    title: 'Methods and references · SplitSTL',
    desc: 'The peer-reviewed methods and open-source code behind SplitSTL: TRELLIS.2, Depth Anything V2, volumetric repair, Chopper-style partitioning, and the open museum data we use.',
    h1: 'Methods and references',
    lead: 'SplitSTL is a tool, not a research project, but it is built on research. This page lists the published methods each tool relies on, the code we run and its licence, and the open data of the collection. References marked “preprint” have not yet been peer reviewed.',
    secs: {
      recon: { h: 'Reconstruction from images', p: 'Image to 3D runs TRELLIS.2 on our own GPU in Vienna. The image is cut out with U²-Net (rembg), encoded with DINOv3 and decoded into a sparse voxel structure, then our post-processing (below) turns it into one watertight solid in millimetres. Text to 3D first draws the object with Z-Image-Turbo (SDXL as a fallback).' },
      relief: { h: 'Depth, tactile reliefs and images', p: 'The photo relief tool runs Depth Anything V2 Small in your browser through transformers.js: the image of a painting or an object never leaves your computer. The optional HD depth runs Depth Anything 3 Mono Large on our GPU. Tactile reliefs for blind and partially sighted visitors follow the layered approach of Reichinger et al. Images can be enlarged with Real-ESRGAN before a lithophane or a relief.' },
      geometry: { h: 'Watertight solids, repair and simplification', p: 'Generated and scanned surfaces are often open or self-intersecting. The mesh repair first fixes a model locally, keeping its original triangles and sharp edges. When that cannot give a valid solid, it rebuilds one volumetrically, deciding inside and outside with generalized winding numbers (Jacobson et al., with the fast approximation of Barill et al.); AI-generated figures use ray parity voted over nine directions as in Nooruddin and Turk. The surface is then extracted with marching cubes and simplified with quadric error metrics, preserving topology.' },
      fab: { h: 'Fabrication and cultural heritage', p: 'Splitting a large model into printable parts with connectors is the problem studied by Chopper. SplitSTL offers a grid partition and a natural-joint partition that cuts each part alone at its narrowest neck, with pins or magnets and engraved part numbers. The heritage literature below frames why replicas and tactile models matter in museums. The photo scan tool runs AliceVision photogrammetry (structure from motion and multi-view stereo) on 20 to 100 photos. The object is segmented in twelve of them with BiRefNet, and only the surface that falls inside its silhouettes in most photos is kept, the principle of the visual hull (Laurentini), so clutter touching the object is left out. The mesh is then closed with the same ray-parity method.' },
    },
    refsH: 'References',
    swH: 'Open-source software',
    swP: 'Libraries that run in SplitSTL without a paper of their own.',
    dataH: 'Open data',
    dataP: 'The figures use open data: the photograph and 3D scan of Michelangelo’s Head of David published by the <a href="https://open.smk.dk/" rel="noopener">Statens Museum for Kunst (SMK), Copenhagen</a>, under the Public Domain Mark 1.0, and the Buddha photo set of <a href="https://github.com/alicevision/dataset_buddha" rel="noopener">AliceVision</a>, under CC BY 4.0.',
    licH: 'Licences of the models we run',
    licP: 'Every model on the paid path allows commercial use. We keep a written audit of each licence and refuse non-commercial components (NVIDIA nvdiffrast, MeshLib, Depth Anything V2 Base/Large) at run time. Details are on the <a href="/about.html#technologies">About page</a>.',
    col: { ref: 'Reference', code: 'Code and licence', used: 'Used in' },
    preprint: 'preprint',
    citeH: 'How to cite SplitSTL',
    cite: 'M. Buessler. SplitSTL: open-source tools to split, scan and prepare 3D models for printing. Software, AGPL-3.0-or-later. Vienna, 2026. https://github.com/MartinBuessler/splitstl',
    availH: 'Code availability',
    avail: 'The complete source code of the site and its tools is public under the GNU AGPL-3.0-or-later licence: <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">github.com/MartinBuessler/splitstl</a>. Only the image-to-3D engine package is not published.',
  },
  fr: {
    title: 'Méthodes et références · SplitSTL',
    desc: 'Les méthodes évaluées par les pairs et le code open source derrière SplitSTL : TRELLIS.2, Depth Anything V2, réparation volumétrique, découpe à la Chopper et les données ouvertes de musée.',
    h1: 'Méthodes et références',
    lead: 'SplitSTL est un outil, pas un projet de recherche, mais il est construit sur la recherche. Cette page liste les méthodes publiées sur lesquelles repose chaque outil, le code que nous exécutons et sa licence, et les données ouvertes de la collection. Les références marquées « prépublication » n’ont pas encore été évaluées par les pairs.',
    secs: {
      recon: { h: 'Reconstruction à partir d’images', p: 'Image en 3D exécute TRELLIS.2 sur notre propre GPU à Vienne. L’image est détourée avec U²-Net (rembg), encodée avec DINOv3 et décodée en structure de voxels creux, puis notre post-traitement (ci-dessous) en fait un solide étanche unique, en millimètres. Texte en 3D dessine d’abord l’objet avec Z-Image-Turbo (SDXL en secours).' },
      relief: { h: 'Profondeur, reliefs tactiles et images', p: 'Le relief photo exécute Depth Anything V2 Small dans votre navigateur via transformers.js : l’image d’un tableau ou d’un objet ne quitte jamais votre ordinateur. La profondeur HD, en option, exécute Depth Anything 3 Mono Large sur notre GPU. Les reliefs tactiles pour les visiteurs aveugles et malvoyants suivent l’approche par couches de Reichinger et al. Les images peuvent être agrandies avec Real-ESRGAN avant une lithophanie ou un relief.' },
      geometry: { h: 'Solides étanches, réparation et simplification', p: 'Les surfaces générées ou scannées sont souvent ouvertes ou auto-intersectées. La réparation corrige d’abord le modèle localement, en gardant ses triangles d’origine et ses arêtes vives. Quand cela ne donne pas un solide valide, elle le reconstruit de façon volumétrique, en décidant l’intérieur et l’extérieur par nombres d’enroulement généralisés (Jacobson et al., avec l’approximation rapide de Barill et al.) ; les figurines générées par IA utilisent la parité de rayons votée sur neuf directions, comme chez Nooruddin et Turk. La surface est ensuite extraite par marching cubes et simplifiée par métriques d’erreur quadrique, en préservant la topologie.' },
      fab: { h: 'Fabrication et patrimoine', p: 'Découper un grand modèle en pièces imprimables avec des connecteurs est le problème étudié par Chopper. SplitSTL propose une découpe en grille et une découpe aux articulations qui coupe chaque pièce seule à son col le plus étroit, avec chevilles ou aimants et numéros gravés. La littérature sur le patrimoine ci-dessous explique pourquoi répliques et modèles tactiles comptent dans les musées. Le scanner par photos fait tourner la photogrammétrie AliceVision (structure-from-motion et stéréo multi-vues) sur 20 à 100 photos. L’objet est détouré sur douze d’entre elles avec BiRefNet, et seule la surface comprise dans ses silhouettes sur la plupart des photos est gardée, selon le principe de l’enveloppe visuelle (Laurentini) : ce qui touche l’objet sans en faire partie est écarté. Le maillage est ensuite fermé avec la même méthode de parité de rayons.' },
    },
    refsH: 'Références',
    swH: 'Logiciels open source',
    swP: 'Bibliothèques qui tournent dans SplitSTL sans article propre.',
    dataH: 'Données ouvertes',
    dataP: 'Les figures utilisent des données ouvertes : la photographie et le scan 3D de la tête du David de Michel-Ange publiés par le <a href="https://open.smk.dk/" rel="noopener">Statens Museum for Kunst (SMK), Copenhague</a>, sous la marque Domaine public 1.0, et le jeu de photos Buddha d’<a href="https://github.com/alicevision/dataset_buddha" rel="noopener">AliceVision</a>, sous licence CC BY 4.0.',
    licH: 'Licences des modèles que nous exécutons',
    licP: 'Chaque modèle du parcours payant autorise l’usage commercial. Nous tenons un audit écrit de chaque licence et refusons à l’exécution les composants non commerciaux (NVIDIA nvdiffrast, MeshLib, Depth Anything V2 Base/Large). Détails sur la <a href="/about.html#technologies">page À propos</a>.',
    col: { ref: 'Référence', code: 'Code et licence', used: 'Utilisé dans' },
    preprint: 'prépublication',
    citeH: 'Citer SplitSTL',
    cite: 'M. Buessler. SplitSTL : outils libres pour découper, scanner et préparer des modèles 3D à l’impression. Logiciel, AGPL-3.0 ou ultérieure. Vienne, 2026. https://github.com/MartinBuessler/splitstl',
    availH: 'Disponibilité du code',
    avail: 'Le code source complet du site et de ses outils est public sous licence GNU AGPL-3.0 ou ultérieure : <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">github.com/MartinBuessler/splitstl</a>. Seul le paquet du moteur d’image en 3D n’est pas publié.',
  },
  de: {
    title: 'Methoden und Literatur · SplitSTL',
    desc: 'Die begutachteten Methoden und der Open-Source-Code hinter SplitSTL: TRELLIS.2, Depth Anything V2, volumetrische Reparatur, Zerlegung nach Chopper und die offenen Museumsdaten.',
    h1: 'Methoden und Literatur',
    lead: 'SplitSTL ist ein Werkzeug, kein Forschungsprojekt, aber es baut auf Forschung auf. Diese Seite nennt die veröffentlichten Methoden hinter jedem Werkzeug, den Code, den wir ausführen, samt Lizenz, und die offenen Daten der Sammlung. Als „Preprint“ markierte Arbeiten sind noch nicht begutachtet.',
    secs: {
      recon: { h: 'Rekonstruktion aus Bildern', p: 'Bild zu 3D führt TRELLIS.2 auf unserer eigenen GPU in Wien aus. Das Bild wird mit U²-Net (rembg) freigestellt, mit DINOv3 kodiert und in eine dünn besetzte Voxelstruktur dekodiert; unsere Nachbearbeitung (unten) macht daraus einen einzigen wasserdichten Körper in Millimetern. Text zu 3D zeichnet das Objekt zuerst mit Z-Image-Turbo (SDXL als Ersatz).' },
      relief: { h: 'Tiefe, taktile Reliefs und Bilder', p: 'Das Fotorelief führt Depth Anything V2 Small über transformers.js in Ihrem Browser aus: Das Bild eines Gemäldes oder Objekts verlässt nie Ihren Computer. Die optionale HD-Tiefe führt Depth Anything 3 Mono Large auf unserer GPU aus. Taktile Reliefs für blinde und sehbehinderte Besucher folgen dem Schichtansatz von Reichinger et al. Bilder lassen sich vor einer Lithophanie oder einem Relief mit Real-ESRGAN vergrößern.' },
      geometry: { h: 'Wasserdichte Körper, Reparatur und Vereinfachung', p: 'Generierte und gescannte Oberflächen sind oft offen oder selbstüberschneidend. Die Reparatur korrigiert ein Modell zuerst lokal und behält dabei seine ursprünglichen Dreiecke und scharfen Kanten. Wenn das keinen gültigen Körper ergibt, baut sie ihn volumetrisch neu auf und entscheidet innen und außen mit verallgemeinerten Windungszahlen (Jacobson et al., mit der schnellen Näherung von Barill et al.); KI-generierte Figuren nutzen Strahlparität, abgestimmt über neun Richtungen wie bei Nooruddin und Turk. Die Oberfläche wird dann mit Marching Cubes extrahiert und topologieerhaltend mit quadratischen Fehlermetriken vereinfacht.' },
      fab: { h: 'Fertigung und Kulturerbe', p: 'Ein großes Modell mit Verbindern in druckbare Teile zu zerlegen, ist das Problem, das Chopper untersucht. SplitSTL bietet eine Rasterzerlegung und eine Zerlegung an natürlichen Fugen, die jedes Teil einzeln an seiner schmalsten Stelle schneidet, mit Stiften oder Magneten und gravierten Teilenummern. Die Literatur zum Kulturerbe unten zeigt, warum Repliken und taktile Modelle in Museen wichtig sind. Der Foto-Scanner rechnet AliceVision-Photogrammetrie (Structure from Motion und Multi-View-Stereo) auf 20 bis 100 Fotos. Das Objekt wird in zwölf davon mit BiRefNet freigestellt, und nur die Oberfläche, die auf den meisten Fotos innerhalb seiner Silhouetten liegt, bleibt erhalten, nach dem Prinzip der visuellen Hülle (Laurentini): Was das Objekt berührt, ohne dazuzugehören, fällt weg. Das Netz wird anschließend mit derselben Strahlparitäts-Methode geschlossen.' },
    },
    refsH: 'Literatur',
    swH: 'Open-Source-Software',
    swP: 'Bibliotheken, die in SplitSTL laufen, ohne eigene Publikation.',
    dataH: 'Offene Daten',
    dataP: 'Die Abbildungen nutzen offene Daten: Foto und 3D-Scan von Michelangelos Kopf des David, veröffentlicht vom <a href="https://open.smk.dk/" rel="noopener">Statens Museum for Kunst (SMK), Kopenhagen</a>, unter der Public Domain Mark 1.0, und den Buddha-Fotosatz von <a href="https://github.com/alicevision/dataset_buddha" rel="noopener">AliceVision</a> unter CC BY 4.0.',
    licH: 'Lizenzen der Modelle, die wir ausführen',
    licP: 'Jedes Modell im kostenpflichtigen Ablauf erlaubt kommerzielle Nutzung. Wir führen ein schriftliches Lizenz-Audit und verweigern nicht-kommerzielle Komponenten (NVIDIA nvdiffrast, MeshLib, Depth Anything V2 Base/Large) zur Laufzeit. Details auf der <a href="/about.html#technologies">Über-uns-Seite</a>.',
    col: { ref: 'Referenz', code: 'Code und Lizenz', used: 'Verwendet in' },
    preprint: 'Preprint',
    citeH: 'SplitSTL zitieren',
    cite: 'M. Buessler. SplitSTL: freie Werkzeuge zum Teilen, Scannen und Vorbereiten von 3D-Modellen für den Druck. Software, AGPL-3.0 oder später. Wien, 2026. https://github.com/MartinBuessler/splitstl',
    availH: 'Verfügbarkeit des Codes',
    avail: 'Der vollständige Quellcode der Website und ihrer Werkzeuge ist unter der Lizenz GNU AGPL-3.0 oder später öffentlich: <a href="https://github.com/MartinBuessler/splitstl" rel="noopener">github.com/MartinBuessler/splitstl</a>. Nur das Paket der Bild-zu-3D-Engine ist nicht veröffentlicht.',
  },
};
