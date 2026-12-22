<div align="center">

<img src="demo/kavero.banner.png" alt="Kavero Studio" width="100%" />

# Kavero Studio

### Own the way you create.

**An open-source creative workspace for AI image generation and design.**

Choose your models. Put your hardware to work. Keep control of your files.<br />
From the first idea to the finished design, make the workflow your own.

[Get started](#quick-start) | [Documentation](documentation/README.md) | [Contribute](CONTRIBUTING.md)

</div>

## Meet Kavero

<a href="https://www.youtube.com/watch?v=Vky86geEtno">
  <img src="https://img.youtube.com/vi/Vky86geEtno/hqdefault.jpg" alt="Watch Intro to Kavero Studio on YouTube" width="720" />
</a>

## Your workspace, from generation to design

Explore an image idea, turn it into a composition, and build a whole visual story around it. Kavero brings image generation, a visual canvas, AI assistance, and reusable creative assets into one workspace you can self-host.

### Generate with the models you choose

Bring your own provider credentials or run supported image models on your own GPU. Explore models in Model Hub, check compatibility, and choose what fits the job. Configure image generation and planning/assistance models independently.

### Turn an image into something of your own

Generation is the starting point. Bring an image onto the canvas, build a composition around it, and shape it into a product visual, social post, or campaign design. **Copilot** uses your canvas as context and proposes changes for you to review.

### Create a connected set of visuals

Use **Sequence** to plan and generate related images together. Build a carousel, storyboard, or campaign with shared references that help keep the visual direction connected.

### Make the infrastructure yours, too

Self-host the application, put supported local hardware to work, and choose where your files live. Your creative workflow should have room to grow as your models, resources, and storage needs change.

**Kavero Connect** explores taking that further: create from a lighter laptop while a paired computer handles image generation on its GPU. It is currently a [private Windows preview](documentation/connect-preview.md).

## See it in action

[![Kavero Studio product demo](demo/kavero-trailer.webp)](demo/kavero-trailer.mp4)

[Watch the product demo](demo/kavero-trailer.mp4)

## Quick start

Install Git, Node.js 22+, pnpm 11.5.2, and Docker with Compose. Keep Docker running.

```bash
git clone https://github.com/Arnob1998/Kavero-Studio.git
cd Kavero-Studio
pnpm install
pnpm run setup
```

Choose **Local Docker**. The wizard guides you through choosing an API provider, setting up a supported local model, or leaving model setup for later.

If you did not start the app from the wizard:

```bash
pnpm setup:run
```

When the app reports **Ready**, open **http://127.0.0.1:3000** and create an account. Keep the terminal open while using Kavero; stop with **Ctrl+C** and start again with `pnpm setup:run`.

Hosted providers use your credentials and may charge for usage. Local image generation has specific [hardware and model requirements](documentation/local-models.md). For installation details, see [Getting started](documentation/getting-started.md).

## Documentation

| | |
|---|---|
| [Getting started](documentation/getting-started.md) | Install and run Kavero locally. |
| [Using Kavero](documentation/using-kavero.md) | Generate, design, and build on your creative work. |
| [Local models](documentation/local-models.md) | Prepare your hardware and set up supported models. |
| [Self-hosting](documentation/self-hosting.md) | Configure your own deployment and services. |
| [Development](documentation/development.md) | Explore the codebase and run it for development. |

[All documentation](documentation/README.md) | [Troubleshooting](documentation/troubleshooting.md) | [Upgrading](documentation/upgrading.md)

## Contributing

Kavero is open source, and contributions are welcome: improve the creative tools, expand integrations, fix bugs, or help with documentation. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, or [open an issue](https://github.com/Arnob1998/Kavero-Studio/issues) to discuss an idea.

## License

[Apache License 2.0](LICENSE)
