# Third-Party Open-Source Notices

Vesper Island incorporates ideas and adapted protocols from the following permissively licensed open-source Windows Dynamic Island projects. All respective copyrights and licenses remain with their original authors:

1. **BrimDeck** (`MoFeng2223/BrimDeck`) — Apache License 2.0
   - Adapted the native QQ Music named-pipe transport protocol (`\\.\pipe\y.qq.com\QQMusicTransportServer`, `QqMediaConnection.cs`), QQ Music lyric query (`QqLyrics.cs`), and Open-Meteo proactive Chinese rain/weather summary logic (`WeatherSources.OpenMeteo.cs`, `WeatherSummary.cs`).
2. **Atoll / dynamic-island-windows** (`Fuwni/dynamic-island-windows`) — MIT License
   - Adapted the LRCLIB multi-fallback synced lyrics lookup, track metadata cleaning, and LRC timestamp binary-search parser (`Services/LyricsService.cs`).
3. **PixelPerch** (`Rover1218/PixelPerch`) — MIT License
   - Adapted the Open-Meteo WMO weather code mapping and compact weather presentation design (`src/widgets/weather.rs`).
