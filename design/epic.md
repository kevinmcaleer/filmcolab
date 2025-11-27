# FilmColab Epics

FilmColab is an online tool for collaborative filmmaking. it helps layout ideas, scripts, storyboards, shot lists, call sheets and production schedules.

The Storyboard is the main focus of FilmColab, and where all the work takes place.

Storyboards are made up of cards that represent scenes or shots in a film.

Each card can contain a description, images, dialogue, camera directions, and other relevant information.

Filmcolab can take a markdown script written with md2script and convert it into a storyboard with cards for each scene and shot.

To make the storyboard more visual, placeholder images can be added to each card, made from simple grey outlines (simliar to how the final cut pro placeholder generator works).

FilmColab is designed to be collaborative, so multiple users can work on the same storyboard at the same time, adding and editing cards as needed (this is achievd through rest api calls and javascript front end). The backend API holds the truth and state of the storyboard.

Cards should have a reading and writing mode, where in the writing mode the markdown is unrendered for easy editing, and in reading mode the markdown is rendered to html for easy viewing - characters such as @kev are convered into their Character names and links to their profiles and the actors playing each role.

A web-based storyboarding tool that can output a final cut pro file with placeholder scenes

# Markdown

Markdown based

Similar to how the md2script and noodleplanner projects work, a code editor should be used to write the markdown that makes up the script and storyboard, with front matter for project specific information. This will make it easy to read and write the script, and also easy to parse and convert into a storyboard, and easy to share with others.

Storyboards can be moved around, inserted between existing cards, grouped into scenes, shots etc
Additional information such as cast, objects used, places filmed can produce automatic shot lists, role calls and props list

Link to md2Script for script output to pdf.

The project should enable users to create an account that contains their storyboards, characters, actors, locations, props etc, they can invite others to join their storyboard for collaboration - these people will need to create an account too to access the storyboard.

There should be multiple levels of account, enabling larger storyboards, with a basic free account only allowing a single storyboard with limited cards (100). The Premium account should allow multiple storyboards with more cards (1000) and the Pro account should allow unlimited storyboards and cards. 

Payment for accounts should be handled through stripe or similar service. on a monthly subscription basis.

Invited users can access a storyboard without needing a paid account, but they cannot create their own storyboards unless they upgrade to a paid account.

We need to be able to add different levels of features to different account types in the future, such as advanced collaboration tools, version history, export options etc.

API Endpoints should have a decorator with the plan type required to access that endpoint, so we can easily manage feature access based on account type.

# Deployment

The code should run in an docker container for easy deployment, with the codebase mounted as a volume for easy updates without rebuilding the container every time.