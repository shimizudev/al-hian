import { load } from "cheerio";
import ky from "ky";

interface AniListTitle {
  romaji?: string;
  english?: string;
  native?: string;
  synonyms?: string[];
}

interface AniListResponse {
  data: {
    Media: {
      id: number;
      title: AniListTitle;
    };
  };
}

interface HiAnimeResult {
  id: string;
  title: string;
  originalTitle?: string;
}

interface MatchResult {
  crunchyrollId: string;
  crunchyrollTitle: string;
  confidence: number;
  matchedWith: string;
  distance: number;
}

function levenshteinDistance(str1: string, str2: string): number {
  const s1 = str1.toLowerCase().trim();
  const s2 = str2.toLowerCase().trim();

  const len1 = s1.length;
  const len2 = s2.length;

  const matrix: number[][] = Array(len1 + 1)
    .fill(null)
    .map(() => Array(len2 + 1).fill(0));

  for (let i = 0; i <= len1; i++) matrix[i]![0] = i;
  for (let j = 0; j <= len2; j++) matrix[0]![j] = j;

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i]![j] = Math.min(
        matrix[i - 1]![j]! + 1, // deletion
        matrix[i]![j - 1]! + 1, // insertion
        matrix[i - 1]![j - 1]! + cost // substitution
      );
    }
  }

  return matrix[len1]![len2]!;
}

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function calculateSimilarity(title1: string, title2: string): number {
  const norm1 = normalizeTitle(title1);
  const norm2 = normalizeTitle(title2);

  if (norm1 === norm2) return 100;

  const distance = levenshteinDistance(norm1, norm2);
  const maxLen = Math.max(norm1.length, norm2.length);

  if (maxLen === 0) return 0;

  const similarity = ((maxLen - distance) / maxLen) * 100;
  return Math.max(0, similarity);
}

function getAllTitleVariants(title: AniListTitle): string[] {
  const variants: string[] = [];

  if (title.romaji) variants.push(title.romaji);
  if (title.english) variants.push(title.english);
  if (title.native) variants.push(title.native);
  if (title.synonyms) variants.push(...title.synonyms);
  return variants.filter((variant, index, self) => {
    const normalized = normalizeTitle(variant);
    return self.findIndex((v) => normalizeTitle(v) === normalized) === index;
  });
}

async function fetchAniListAnime(anilistId: number): Promise<AniListTitle> {
  const query = `
      query ($id: Int) {
        Media(id: $id, type: ANIME) {
          id
          title {
            romaji
            english
            native
          }
         synonyms
        }
      }
    `;

  const variables = { id: anilistId };

  const response = await ky.post<AniListResponse>(
    "https://graphql.anilist.co",
    {
      json: {
        query,
        variables,
      },
    }
  );

  if (!response.ok) {
    throw new Error(`AniList API error: ${response.status} 😢`);
  }

  const data = await response.json();
  return data.data.Media.title;
}

async function searchHiAnime(query: string): Promise<HiAnimeResult[]> {
  const url = `https://hianime.to/search?keyword=${encodeURIComponent(query)}`;

  const response = await ky.get<string>(url).text();

  const $ = load(response);
  const results = $(".flw-item")
    .map((i, e) => {
      const $e = $(e);

      const title = $e.find(".film-name a").text().trim();
      const jName = $e.find(".film-name a").data("jname");
      const id =
        $e.find(".film-name a")
          .attr("href")
          ?.match(/\/([^/?]+)/)?.[1] || "";

      return {
        title,
        originalTitle: jName,
        id,
      } as HiAnimeResult;
    })
    .get();

  return results;
}

async function findBestMatch(anilistId: number): Promise<MatchResult | null> {
  const titleData = await fetchAniListAnime(anilistId);
  const titleVariants = getAllTitleVariants(titleData);

  if (titleVariants.length === 0) {
    console.log("No title variants found");
    return null;
  }

  const searchPromises = titleVariants.map((variant) => searchHiAnime(variant));

  const searchResults = await Promise.all(searchPromises);

  const allHiAnimeResults = searchResults.flat();

  if (allHiAnimeResults.length === 0) {
    console.log("No hianime results found");
    return null;
  }

  let bestMatch: MatchResult | null = null;
  let highestScore = 0;

  for (const crResult of allHiAnimeResults) {
    for (const variant of titleVariants) {
      const similarity = calculateSimilarity(variant, crResult.title);
      const distance = levenshteinDistance(
        normalizeTitle(variant),
        normalizeTitle(crResult.title)
      );

      const bonusMultiplier =
        normalizeTitle(variant) === normalizeTitle(crResult.title) ? 1.1 : 1.0;

      const finalScore = similarity * bonusMultiplier;

      if (finalScore > highestScore) {
        highestScore = finalScore;
        bestMatch = {
          crunchyrollId: crResult.id,
          crunchyrollTitle: crResult.title,
          confidence: Math.min(finalScore, 100),
          matchedWith: variant,
          distance: distance,
        };
      }
    }
  }

  return bestMatch;
}

async function example() {
  console.log("🌸 Starting anime matching process...\n");

  const anilistId = 162804;

  try {
    const match = await findBestMatch(anilistId);

    if (match) {
      console.log("\n Best match found!");
      console.log(`Hianime ID: ${match.crunchyrollId}`);
      console.log(`Title: ${match.crunchyrollTitle}`);
      console.log(`Confidence: ${match.confidence.toFixed(2)}%`);
      console.log(`Matched with: ${match.matchedWith}`);
      console.log(`Distance: ${match.distance}`);
    } else {
      console.log("\nNo match found...");
    }
  } catch (error) {
    console.error("Error:", error);
  }
}

example();

export {
  findBestMatch,
  calculateSimilarity,
  levenshteinDistance,
  type MatchResult,
  type HiAnimeResult,
};
