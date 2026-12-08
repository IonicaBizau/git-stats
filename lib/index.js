"use strict";

const Ul = require("ul")
const Fs = require("fs")
const Path = require("path")
const Abs = require("abs")
const ReadJson = require("r-json")
const WriteJson = require("w-json")
const Moment = require("moment")
const Gry = require("gry")
const IsThere = require("is-there")
const CliPie = require("cli-pie")
const CliGhCal = require("cli-gh-cal")
const GitLogParser = require("gitlog-parser").parse
const ChildProcess = require("child_process")
const Deffy = require("deffy")
const Typpy = require("typpy")
const Spawn = ChildProcess.spawn
const IterateObject = require("iterate-object")

/**
 * xdgDir
 * Returns the XDG base directory stored in the provided environment
 * variable, or the fallback (relative to the home directory) if it is not
 * set or not absolute (as required by the XDG Base Directory Specification).
 *
 * @name xdgDir
 * @function
 * @param {String} envVar The environment variable name.
 * @param {String} fallback The fallback path.
 * @return {String} The directory path.
 */
function xdgDir(envVar, fallback) {
    const dir = process.env[envVar]
    return dir && Path.isAbsolute(dir) ? dir : Abs(fallback)
}

/**
 * legacyOrXdg
 * Returns the legacy path (in the home directory) if it exists,
 * otherwise the XDG-compliant path.
 *
 * @name legacyOrXdg
 * @function
 * @param {String} legacyPath The legacy path.
 * @param {String} xdgPath The XDG path.
 * @return {String} The path to use.
 */
function legacyOrXdg(legacyPath, xdgPath) {
    return IsThere(legacyPath) ? legacyPath : xdgPath
}

// Constants
const DATE_FORMAT = "MMM D, YYYY"
const LEGACY_STORE = Abs("~/.git-stats")
const XDG_STORE = Path.join(xdgDir("XDG_STATE_HOME", "~/.local/state"), "git-stats", "git-stats.json")
const DEFAULT_STORE = legacyOrXdg(LEGACY_STORE, XDG_STORE)
const DEFAULT_DATA = {
    commits: {}
}
const LEGACY_CONFIG_PATH = Abs("~/.git-stats-config.js")
const XDG_CONFIG_PATH = Path.join(xdgDir("XDG_CONFIG_HOME", "~/.config"), "git-stats", "git-stats-config.js")
const CONFIG_PATH = legacyOrXdg(LEGACY_CONFIG_PATH, XDG_CONFIG_PATH)
const LEVELS = [0, 1, 2, 3, 4]


class GitStats {
    /**
     * GitStats
     *
     * @name GitStats
     * @function
     * @param {String} dataPath Path to the data file.
     * @return {GitStats} The `GitStats` instance.
     */
    constructor(dataPath) {
        this.path = Abs(Deffy(dataPath, DEFAULT_STORE));
        this.config = {};
    }

    /**
     * getConfig
     * Fetches the configuration object from file (`~/.git-stats-config.js` if
     * it exists, otherwise `$XDG_CONFIG_HOME/git-stats/git-stats-config.js`).
     *
     * @name getConfig
     * @function
     * @param {Function} callback The callback function.
     * @return {Object|Undefined} If no callback is provided, the configuration object will be returned.
     */
    getConfig(callback) {
        let data = {},
            err = null;

        try {
            data = require(CONFIG_PATH);
        } catch (err) {
            if (err.code === "MODULE_NOT_FOUND") {
                err = null;
                data = {};
            }
        }

        if (callback) {
            return callback(err, data);
        } else {
            if (err) {
                throw err;
            }
        }

        return data;
    }

    /**
     * initConfig
     * Inits the configuration field (`this.config`).
     *
     * @name initConfig
     * @function
     * @param {Object|String} input The path to a custom git-stats configuration file or the configuration object.
     * @param {Function} callback The callback function.
     */
    initConfig(input, callback) {

        const self = this;

        if (Typpy(input, Function)) {
            callback = input;
            input = null;
        }

        input = input || CONFIG_PATH;

        // Handle object input
        if (Typpy(input, Object)) {
            this.config = Ul.deepMerge(input, GitStats.DEFAULT_CONFIG);
            callback && callback(null, this.config);
            return this.config;
        }

        if (callback) {
            this.getConfig(function (err, data) {
                if (err) {
                    return callback(err);
                }
                self.initConfig(data, callback);
            });
        } else {
            this.initConfig(this.getConfig());
        }
    }

    /**
     * record
     * Records a new commit.
     *
     * @name record
     * @function
     * @param {Object} data The commit data containing:
     *
     *  - `date` (String|Date): The date object or a string in a format that can be parsed.
     *  - `url` (String): The repository remote url.
     *  - `hash` (String): The commit hash.
     *  - `_data` (Object): If this field is provided, it should be the content of the git-stats data file as object. It will be modified in-memory and then returned.
     *  - `save` (Boolean): If `false`, the result will *not* be saved in the file.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    record(data, callback) {

        const self = this;

        // Validate data
        callback = callback || function (err) {
            if (err) throw err;
        };
        data = Object(data);

        if (typeof data.date === "string") {
            data.date = new Moment(new Date(data.date));
        }

        if (!/^moment|date$/.test(Typpy(data.date))) {
            callback(new Error("The date field should be a string or a date object."));
            return GitStats;
        } else if (Typpy(data.date, Date)) {
            data.date = Moment(data.date);
        }

        if (typeof data.hash !== "string" || !data.hash) {
            callback(new Error("Invalid hash."));
            return GitStats;
        }

        // This is not used, but remains here just in case we need
        // it in the future
        if (typeof data.url !== "string" || !data.url) {
            delete data.url;
        }

        function modify(err, stats) {

            const commits = stats.commits,
                day = data.date.format(DATE_FORMAT),
                today = commits[day] = Object(commits[day]);

            today[data.hash] = 1;

            if (data.save === false) {
                callback(null, stats);
            } else {
                self.save(stats, callback);
            }

            return stats;
        }

        // Check if we have input data
        if (data._data) {
            return modify(null, data._data);
        } else {
            // Get stats
            self.get(modify);
        }

        return self;
    }

    /**
     * removeCommit
     * Deletes a specifc commit from the history.
     *
     * @name record
     * @function
     * @param {Object} data The commit data containing:
     *
     *  - `date` (String|Date): The date object or a string in a format that can be parsed. If not provided, the hash object will be searched in all dates.
     *  - `hash` (String): The commit hash.
     *  - `_data` (Object): If this field is provided, it should be the content of the git-stats data file as object. It will be modified in-memory and then returned.
     *  - `save` (Boolean): If `false`, the result will *not* be saved in the file.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    removeCommit(data, callback) {

        const self = this;

        // Validate data
        callback = callback || function (err) {
            if (err) throw err;
        };
        data = Object(data);

        if (typeof data.date === "string") {
            data.date = new Moment(new Date(data.date));
        }

        if (!/^moment|date$/.test(Typpy(data.date))) {
            data.date = null;
        } else if (Typpy(data.date, Date)) {
            data.date = Moment(data.date);
        }

        if (typeof data.hash !== "string" || !data.hash) {
            callback(new Error("Invalid hash."));
            return GitStats;
        }

        function modify(err, stats) {

            if (err) {
                return callback(err);
            }
            if (!data.date) {
                IterateObject(stats.commits, function (todayObj) {
                    delete todayObj[data.hash];
                });
            } else {
                const commits = stats.commits,
                    day = data.date.format(DATE_FORMAT),
                    today = commits[day] = Object(commits[day]);

                delete today[data.hash];
            }

            if (data.save === false) {
                callback(null, stats);
            } else {
                self.save(stats, callback);
            }

            return stats;
        }

        // Check if we have input data
        if (data._data) {
            return modify(null, data._data);
        } else {
            // Get stats
            self.get(modify);
        }

        return self;
    }

    /**
     * get
     * Gets the git stats.
     *
     * @name get
     * @function
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    get(callback) {
        const self = this;
        ReadJson(self.path, function (err, data) {

            if (err && err.code === "ENOENT") {
                return self.save(DEFAULT_DATA, function (err) {
                    callback(err, DEFAULT_DATA);
                });
            }

            if (err) {
                return callback(err);
            }
            callback(null, data);
        });
        return self;
    }

    /**
     * save
     * Saves the provided stats.
     *
     * @name save
     * @function
     * @param {Object} stats The stats to be saved.
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    save(stats, callback) {
        try {
            Fs.mkdirSync(Path.dirname(this.path), { recursive: true });
        } catch (err) {
            return callback(err), this;
        }
        WriteJson(this.path, stats, callback);
        return this;
    }

    /**
     * iterateDays
     * Iterate through the days, calling the callback function on each day.
     *
     * @name iterateDays
     * @function
     * @param {Object} data An object containing the following fields:
     *
     *  - `start` (Moment): A `Moment` date object representing the start date (default: *an year ago*).
     *  - `end` (Moment): A `Moment` date object representing the end date (default: *now*).
     *  - `format` (String): The format of the date (default: `"MMM D, YYYY"`).
     *
     * @param {Function} callback The callback function called with the current day formatted (type: string) and the `Moment` date object.
     * @return {GitStats} The `GitStats` instance.
     */
    iterateDays(data, callback) {

        if (typeof data === "function") {
            callback = data;
            data = undefined;
        }

        // Merge the defaults
        data.end = data.end || Moment();
        data.start = data.start || Moment().subtract(1, "years");
        data.format = data.format || DATE_FORMAT;

        let start = new Moment(data.start.format(DATE_FORMAT), DATE_FORMAT),
            end = new Moment(data.end.format(DATE_FORMAT), DATE_FORMAT),
            tomrrow = Moment(end.format(DATE_FORMAT), DATE_FORMAT).add(1, "days"),
            endStr = tomrrow.format(DATE_FORMAT),
            cDay = null;

        while (start.format(DATE_FORMAT) !== endStr) {
            cDay = start.format(data.format);
            callback(cDay, start);
            start.add(1, "days");
        }

        return this;
    }

    /**
     * graph
     * Creates an object with the stats on the provided period (default: *last year*).
     *
     * @name graph
     * @function
     * @param {Object} data The object passed to the `iterateDays` method.
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    graph(data, callback) {

        if (typeof data === "function") {
            callback = data;
            data = undefined;
        }

        const self = this;

        // Get commits
        self.get(function (err, stats) {
            if (err) {
                return callback(err);
            }

            let cDayObj = null,
                year = {};

            // Iterate days
            self.iterateDays(data, function (cDay) {
                cDayObj = Object(stats.commits[cDay]);
                cDayObj = year[cDay] = {
                    _: cDayObj,
                    c: Object.keys(cDayObj).length
                };
            });

            callback(null, year);
        });

        return self;
    }

    /**
     * calendar
     * Creates the calendar data for the provided period (default: *last year*).
     *
     * @name calendar
     * @function
     * @param {Object} data The object passed to the `graph` method.
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    calendar(data, callback) {

        const self = this;

        self.graph(data, function (err, graph) {
            if (err) {
                return callback(err);
            }

            let cal = {
                    total: 0,
                    days: {},
                    cStreak: 0,
                    lStreak: 0,
                    max: 0,
                    activeDays: 0
                },
                cDay = null,
                days = Object.keys(graph),
                levels = null,
                cLevel = 0;

            days.forEach(function (c) {
                cDay = graph[c];
                cal.total += cDay.c;
                if (cDay.c > cal.max) {
                    cal.max = cDay.c;
                }

                if (cDay.c > 0) {
                    cal.activeDays++;
                    if (++cal.cStreak > cal.lStreak) {
                        cal.lStreak = cal.cStreak;
                    }
                } else {
                    cal.cStreak = 0;
                }
            });

            levels = cal.max / (LEVELS.length * 2);
            days.forEach(function (c) {
                cDay = graph[c];
                cal.days[c] = {
                    c: cDay.c,
                    level: !levels ?
                        0 : (cLevel = Math.round(cDay.c / levels)) >= 4 ?
                        4 : !cLevel && cDay.c > 0 ? 1 : cLevel
                };
            });

            callback(null, cal);
        });
        return self;
    }

    /**
     * ansiCalendar
     * Creates the ANSI contributions calendar.
     *
     * @name ansiCalendar
     * @function
     * @param {Object} options The object passed to the `calendar` method.
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    ansiCalendar(options, callback) {

        if (typeof options === "function") {
            callback = options;
            options = undefined;
        }

        const self = this;

        // Get calendar data which includes activeDays
        self.calendar(options, function (err, calendarData) {
            if (err) {
                return callback(err);
            }

            let cal = [],
                data = {
                    theme: options.theme,
                    start: options.start,
                    end: options.end,
                    firstDay: options.firstDay // [DEPRECATED] https://github.com/IonicaBizau/git-stats/issues/121
                        ,
                    cal: cal,
                    raw: options.raw,
                    activeDays: calendarData.activeDays
                };

            self.iterateDays(options, function (cDay) {
                const cDayObj = calendarData.days[cDay];
                if (!cDayObj) {
                    return;
                }
                cal.push([cDay, cDayObj.c]);
            });

            callback(null, CliGhCal(cal, data));
        });

        return self;
    }

    /**
     * authors
     * Creates an array with the authors of a git repository.
     *
     * @name authors
     * @function
     * @param {String|Object} options The repo path or an object containing the following fields:
     *
     *  - `repo` (String): The repository path.
     *  - `start` (String): The start date.
     *  - `end` (String): The end date.
     *  - `author` (String): If provided, only the commits of the matching authors will be counted.
     *  - `no_merges` (Boolean): If `true`, the merge commits will be ignored.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    authors(options, callback) {
        const repo = new Gry(options.repo);
        repo.exec(['shortlog', '-s', '-n', '--all', '--since', options.start.toString(), '--until', options.end.toString()].concat(GitStats.logFilterArgs(options)), function (err, stdout) {
            if (err) {
                return callback(err);
            }
            const pieData = stdout.split("\n").filter(Boolean).map(function (c) {
                const splits = c.split("\t").map(function (cc) {
                    return cc.trim();
                });
                return {
                    value: parseInt(splits[0]),
                    label: splits[1]
                };
            });
            callback(null, pieData);
        });
        return this;
    }

    /**
     * authorsPie
     * Creates the authors pie.
     *
     * @name authorsPie
     * @function
     * @param {String|Object} options The repo path or an object containing the following fields:
     *
     *  - `repo` (String): The repository path.
     *  - `radius` (Number): The pie radius.
     *  - `no_ansi` (Boolean): If `true`, the pie will not contain ansi characters.
     *  - `raw` (Boolean): If `true`, the raw JSON will be displayed.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    authorsPie(options, callback) {

        if (typeof options === "string") {
            options = {
                repo: options
            };
        }

        options = Ul.merge(options, {
            radius: process.stdout.rows / 2 || 20
        });

        if (!IsThere(options.repo)) {
            return callback(new Error("The repository folder doesn't exist."));
        }

        let self = this,
            repo = new Gry(options.repo),
            pie = null,
            pieData = [];

        self.authors(options, function (err, authors) {
            const maxAuthors = 2 * options.radius;
            if (err) {
                return callback(err);
            }
            if (authors.length > maxAuthors) {
                let others = {
                    value: authors.slice(maxAuthors).reduce(function (a, b) {
                        return a + b.value;
                    }, 0),
                    label: "Others"
                };
                authors = authors.slice(0, maxAuthors);
                authors.push(others);
            }

            let data = {
                legend: true,
                flat: true,
                no_ansi: options.no_ansi,
                authors: authors
            };

            callback(null, options.raw ? data : new CliPie(options.radius, authors, data).toString());
        });

        return self;
    }

    /**
     * authorsStats
     * Creates an array with the authors and their additions/deletions statistics.
     *
     * @name authorsStats
     * @function
     * @param {String|Object} options The repo path or an object containing the following fields:
     *
     *  - `repo` (String): The repository path.
     *  - `start` (String): The start date.
     *  - `end` (String): The end date.
     *  - `mode` (String): 'additions', 'deletions', or 'both' (default: 'both').
     *  - `author` (String): If provided, only the commits of the matching authors will be counted.
     *  - `no_merges` (Boolean): If `true`, the merge commits will be ignored.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    authorsStats(options, callback) {
        if (typeof options === "string") {
            options = {
                repo: options
            };
        }

        // Set default dates if not provided
        options = Ul.merge(options, {
            start: options.start || Moment().subtract(1, "years"),
            end: options.end || Moment()
        });

        const repo = new Gry(options.repo);
        const mode = options.mode || 'both';
        
        // Use git log with --numstat to get additions and deletions
        // The author lines are prefixed with a marker so that they cannot be
        // confused with the numstat lines (e.g. `-\t-\tfile` for binary files)
        const AUTHOR_MARKER = "\u0000author:";
        repo.exec(['log', '--pretty=format:%x00author:%aN', '--numstat', '--since', options.start.toString(), '--until', options.end.toString()].concat(GitStats.logFilterArgs(options)), function (err, stdout) {
            if (err) {
                return callback(err);
            }
            
            const lines = stdout.split('\n');
            const authorStats = {};
            let currentAuthor = null;
            
            lines.forEach(function(line) {
                if (line.startsWith(AUTHOR_MARKER)) {
                    currentAuthor = line.slice(AUTHOR_MARKER.length).trim();
                    if (!authorStats[currentAuthor]) {
                        authorStats[currentAuthor] = { additions: 0, deletions: 0 };
                    }
                } else if (currentAuthor && line.trim()) {
                    // This is a numstat line (additions, deletions, filename)
                    const parts = line.split('\t');
                    if (parts.length >= 2) {
                        const additions = parseInt(parts[0]) || 0;
                        const deletions = parseInt(parts[1]) || 0;
                        authorStats[currentAuthor].additions += additions;
                        authorStats[currentAuthor].deletions += deletions;
                    }
                }
            });
            
            // Convert to array format and sort by the requested metric
            const result = Object.keys(authorStats).map(function(author) {
                const stats = authorStats[author];
                let value;
                let label = author;
                
                if (mode === 'additions') {
                    value = stats.additions;
                    label += ` (+${stats.additions})`;
                } else if (mode === 'deletions') {
                    value = stats.deletions;
                    label += ` (-${stats.deletions})`;
                } else {
                    value = stats.additions + stats.deletions;
                    label += ` (+${stats.additions}/-${stats.deletions})`;
                }
                
                return {
                    value: value,
                    label: label,
                    author: author,
                    additions: stats.additions,
                    deletions: stats.deletions
                };
            }).filter(function(item) {
                return item.value > 0;
            }).sort(function(a, b) {
                return b.value - a.value;
            });
            
            callback(null, result);
        });
        return this;
    }

    /**
     * authorsStatsPie
     * Creates a pie chart showing author statistics (additions/deletions).
     *
     * @name authorsStatsPie
     * @function
     * @param {String|Object} options The repo path or an object containing the following fields:
     *
     *  - `repo` (String): The repository path.
     *  - `start` (String): The start date.
     *  - `end` (String): The end date.
     *  - `mode` (String): 'additions', 'deletions', or 'both' (default: 'both').
     *  - `radius` (Number): The pie radius.
     *  - `no_ansi` (Boolean): If `true`, the pie will not contain ansi characters.
     *  - `raw` (Boolean): If `true`, the raw JSON will be displayed.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    authorsStatsPie(options, callback) {
        if (typeof options === "string") {
            options = {
                repo: options
            };
        }

        options = Ul.merge(options, {
            radius: process.stdout.rows / 2 || 20,
            mode: 'both'
        });

        if (!IsThere(options.repo)) {
            return callback(new Error("The repository folder doesn't exist."));
        }

        let self = this;

        self.authorsStats(options, function (err, authors) {
            if (err) {
                return callback(err);
            }

            const maxAuthors = 2 * options.radius;
            if (authors.length > maxAuthors) {
                let others = {
                    value: authors.slice(maxAuthors).reduce(function (a, b) {
                        return a + b.value;
                    }, 0),
                    label: "Others"
                };
                authors = authors.slice(0, maxAuthors);
                authors.push(others);
            }

            let data = {
                legend: true,
                flat: true,
                no_ansi: options.no_ansi,
                authors: authors
            };

            callback(null, options.raw ? data : new CliPie(options.radius, authors, data).toString());
        });

        return self;
    }

    /**
     * globalActivity
     * Creates the global contributions calendar (all commits made by all committers).
     *
     * @name globalActivity
     * @function
     * @param {String|Object} options The repo path or an object containing the following fields:
     *
     *  - `repo` (String): The repository path.
     *  - `start` (String): The start date.
     *  - `end` (String): The end date.
     *  - `theme` (String|Object): The calendar theme.
     *  - `raw` (Boolean): If `true`, the raw JSON will be displayed.
     *  - `author` (String): If provided, only the commits of the matching authors will be displayed.
     *  - `no_merges` (Boolean): If `true`, the merge commits will be ignored.
     *
     * @param {Function} callback The callback function.
     * @return {GitStats} The `GitStats` instance.
     */
    globalActivity(options, callback) {

        if (typeof options === "string") {
            options = {
                repo: options
            };
        }

        options.repo = Abs(options.repo);

        if (!IsThere(options.repo)) {
            return callback(new Error("The repository folder doesn't exist."));
        }

        let commits = {},
            today = null,
            cal = [];

        let logArgs = ["log", "--since", options.start.format(DATE_FORMAT), "--until", options.end.format(DATE_FORMAT)].concat(GitStats.logFilterArgs(options))

        GitLogParser(Spawn("git", logArgs, {
            cwd: options.repo
        }).stdout).on("commit", function (commit) {
            if (!commit) {
                return;
            }
            today = Moment(commit.date).format(DATE_FORMAT);
            commits[today] = commits[today] || 0;
            ++commits[today];
        }).on("error", function (err) {
            callback(err);
        }).on("finish", function () {
            Object.keys(commits).forEach(function (c) {
                cal.push([c, commits[c]])
            });
            let data = {
                theme: options.theme,
                start: options.start,
                end: options.end,
                cal: cal,
                raw: options.raw
            };
            callback(null, CliGhCal(cal, data));
        });

        return this;
    }
}

/**
 * logFilterArgs
 * Creates the extra `git log` arguments used to filter the commits.
 *
 * @name logFilterArgs
 * @function
 * @param {Object} options An object containing the following fields:
 *
 *  - `author` (String): If provided, only the commits of the matching authors will be included (`--author`).
 *  - `no_merges` (Boolean): If `true`, the merge commits will be ignored (`--no-merges`).
 *
 * @return {Array} The git arguments.
 */
GitStats.logFilterArgs = function (options) {
    options = Object(options)
    let args = []
    if (options.author) {
        args.push("--author", options.author)
    }
    if (options.no_merges) {
        args.push("--no-merges")
    }
    return args
}

// Defaults
GitStats.CONFIG_PATH = CONFIG_PATH
GitStats.DEFAULT_STORE = DEFAULT_STORE
GitStats.DEFAULT_CONFIG = {
    // Dark theme by default
    theme: "DARK"

        // This defaults in library
        ,
    path: undefined

        // [DEPRECATED] https://github.com/IonicaBizau/git-stats/issues/121
        // This defaults in cli-gh-cal
        ,
    first_day: undefined

        // This defaults to *one year ago*
        ,
    since: undefined

        // This defaults to *now*
        ,
    until: undefined

        // Don't show authors by default
        ,
    authors: false

        // No global activity by default
        ,
    global_activity: false

        // Include merge commits by default
        // If true, merge commits will be ignored (like `git log --no-merges`)
        ,
    no_merges: false
};

module.exports = GitStats;